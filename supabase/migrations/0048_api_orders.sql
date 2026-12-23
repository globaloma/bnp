  -- ---------------------------------------------------------------------------
  -- Public API v1: orders.
  --
  -- Lets an integrator submit orders for fulfilment (POST /api/v1/orders) and
  -- track them (GET /api/v1/orders, GET /api/v1/orders/{orderRef}).
  --
  -- * order_channel gains 'api', so API orders are told apart from dashboard,
  --   storefront and BNP Shop orders everywhere orders are listed.
  --
  -- * api_orders is one row per order submitted through the API, in either
  --   environment:
  --     - `reference` is the integrator's own order id. It is unique per merchant
  --       and environment, so a retried request can never create the order
  --       twice (the route claims the reference before it writes any order).
  --     - live orders point at the real order lines through `order_ref`; the
  --       lines themselves live in `orders` like any other order, so stock,
  --       billing, the warehouse screens and the merchant dashboard all treat
  --       them normally.
  --     - test (sandbox) orders write NO order lines, hold no stock and bill
  --       nothing. The order the API returned is kept in `sandbox` so the
  --       integrator can fetch it back exactly as created.
  --
  -- RLS on with no policies: service-role access only, like api_keys (0047).
  -- ---------------------------------------------------------------------------

  -- A new enum value can't be used in the transaction that adds it, so this
  -- runs on its own, before the table (which doesn't reference it anyway).
  alter type order_channel add value if not exists 'api';

  begin;

  create table if not exists api_orders (
    id           uuid primary key default gen_random_uuid(),
    partner_id   uuid not null references partners (id) on delete cascade,
    api_key_id   uuid references api_keys (id) on delete set null,
    environment  text not null check (environment in ('test', 'live')),
    reference    text not null check (length(reference) between 1 and 100),
    order_ref    text not null,
    sandbox      jsonb,
    created_at   timestamptz not null default now(),
    unique (partner_id, environment, reference),
    unique (partner_id, environment, order_ref)
  );

  create index if not exists api_orders_partner_created_idx
    on api_orders (partner_id, environment, created_at desc);

  alter table api_orders enable row level security;
  -- Intentionally no policies: service-role access only.

  comment on table api_orders is
    'Orders submitted through /api/v1: the integrator''s reference, the BNP order_ref, and the stored sandbox order for test keys. Service-role access only.';

  -- Keys already issued get the order scopes, so merchants don't have to
  -- re-issue keys to use the new endpoints. New keys get them at creation.
  update api_keys
  set scopes = (
    select array_agg(distinct s order by s)
    from unnest(scopes || array['orders:read', 'orders:write']) as s
  )
  where revoked_at is null;

  commit;
