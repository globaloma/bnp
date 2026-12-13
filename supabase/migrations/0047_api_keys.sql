-- ---------------------------------------------------------------------------
-- Public API keys (v1).
--
-- Lets a merchant's own systems (e.g. an integration partner building against
-- BNP) authenticate to the /api/v1 endpoints. Each key belongs to one partner
-- and acts as that partner, so pricing, RLS-equivalent scoping and billing all
-- follow the merchant it is issued to.
--
-- Keys come in two environments:
--   * test  -- a sandbox key, for building and testing before go-live. Quote
--              endpoints price normally (read-only); write endpoints (added
--              later) must not touch real fulfilment/billing.
--   * live  -- the real thing.
--
-- The full key is shown to the issuer exactly once, at creation. We only ever
-- store its SHA-256 hash (hex) plus a short, non-secret prefix for display
-- ("bnp_live_ab12cd…"), so a leaked database row cannot be used to call the API.
--
-- RLS is enabled with NO policies: the table is reachable only through the
-- service-role client (see src/lib/supabase/admin.ts), which every API route
-- and the mint script use after their own checks. The anon/authenticated keys
-- can never read a hash.
-- ---------------------------------------------------------------------------

begin;

create table if not exists api_keys (
  id           uuid primary key default gen_random_uuid(),
  partner_id   uuid not null references partners (id) on delete cascade,
  name         text not null,
  environment  text not null check (environment in ('test', 'live')),
  key_prefix   text not null,
  key_hash     text not null unique,
  scopes       text[] not null default '{}',
  active       boolean not null default true,
  last_used_at timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now()
);

create index if not exists api_keys_partner_id_idx on api_keys (partner_id);
-- Lookups on every request are by hash; it is already unique, but the index
-- also covers the active/not-revoked filter path.
create index if not exists api_keys_key_hash_idx on api_keys (key_hash);

alter table api_keys enable row level security;
-- Intentionally no policies: service-role access only.

comment on table api_keys is
  'Per-merchant API keys for /api/v1. Only the SHA-256 hash is stored; service-role access only.';

commit;
