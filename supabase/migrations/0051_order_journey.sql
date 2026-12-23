-- ---------------------------------------------------------------------------
-- Order journey: the warehouse accepts or declines each order, and delivery
-- orders get a rider before they leave.
--
-- Merchants follow a short set of steps instead of the warehouse statuses:
--
--   Delivery: Order placed -> Accepted -> Rider assigned -> Picked up
--             -> In transit -> Delivered
--   Pickup:   Order placed -> Accepted -> Picking -> Delivered (collected)
--
-- Pickup covers walk-in collection and the merchant's own rider collecting.
-- The steps are worked out in the app (src/lib/order-journey.ts) from the
-- existing status plus the fields added here; picking, packing, stock and
-- billing are unchanged.
--
--   accepted_at / accepted_by   set by accept_order
--   declined_at / declined_reason  set by decline_order, which also cancels
--                                  the order (releasing its stock)
--   rider_name / rider_phone / rider_assigned_at  set by assign_rider
--
-- Picking can't start until the order is accepted (orders_journey_guard), and
-- only warehouse staff, admins or the server can set these fields.
-- ---------------------------------------------------------------------------

begin;

alter table orders add column if not exists accepted_at timestamptz;
alter table orders add column if not exists accepted_by uuid references partners (id) on delete set null;
alter table orders add column if not exists declined_at timestamptz;
alter table orders add column if not exists declined_reason text;
alter table orders add column if not exists rider_name text;
alter table orders add column if not exists rider_phone text;
alter table orders add column if not exists rider_assigned_at timestamptz;

-- Orders the warehouse is already working on (or has finished) count as accepted.
update orders set accepted_at = coalesce(accepted_at, placed_at)
where status in ('Picking', 'Packed', 'Dispatched', 'Delivered', 'Returned', 'Damaged');

-- Guard: only the warehouse, admins or the server set the journey fields, and
-- an order has to be accepted before it can be picked.
create or replace function orders_journey_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  trusted boolean := auth.uid() is null or is_fulfillment_center() or is_admin();
begin
  if tg_op = 'INSERT' then
    if not trusted then
      new.accepted_at := null; new.accepted_by := null;
      new.declined_at := null; new.declined_reason := null;
      new.rider_name := null; new.rider_phone := null; new.rider_assigned_at := null;
    end if;
    return new;
  end if;

  if not trusted then
    new.accepted_at := old.accepted_at; new.accepted_by := old.accepted_by;
    new.declined_at := old.declined_at; new.declined_reason := old.declined_reason;
    new.rider_name := old.rider_name; new.rider_phone := old.rider_phone;
    new.rider_assigned_at := old.rider_assigned_at;
  end if;

  if new.status is distinct from old.status
     and new.status in ('Picking', 'Packed', 'Dispatched')
     and old.status in ('Created', 'Reserved')
     and new.accepted_at is null then
    raise exception 'Accept the order before picking it.' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists orders_journey_guard on orders;
create trigger orders_journey_guard before insert or update on orders
  for each row execute function orders_journey_guard();

-- Accept: the warehouse takes the order on.
create or replace function accept_order(p_partner uuid, p_order_ref text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  n int;
begin
  perform require_warehouse();
  update orders set accepted_at = now(), accepted_by = auth.uid()
  where partner_id = p_partner and order_ref = p_order_ref
    and status = 'Reserved' and accepted_at is null;
  get diagnostics n = row_count;
  if n = 0 then
    if exists (select 1 from orders where partner_id = p_partner and order_ref = p_order_ref
               and accepted_at is not null and status <> 'Cancelled') then
      return scan_result(true, 'success', 'Already accepted.');
    end if;
    return scan_result(false, 'error', 'This order can''t be accepted (it may have been cancelled).');
  end if;
  return scan_result(true, 'success', 'Order accepted.');
end $$;

-- Decline: cancels the order (the stock is released by orders_apply_stock).
create or replace function decline_order(p_partner uuid, p_order_ref text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  reason text := nullif(btrim(coalesce(p_reason, '')), '');
  n int;
begin
  perform require_warehouse();
  if reason is null or length(reason) < 3 then
    return scan_result(false, 'error', 'Say why you are declining, so the merchant knows.');
  end if;
  update orders set status = 'Cancelled', declined_at = now(), declined_reason = left(reason, 300)
  where partner_id = p_partner and order_ref = p_order_ref
    and status in ('Created', 'Reserved') and accepted_at is null;
  get diagnostics n = row_count;
  if n = 0 then
    return scan_result(false, 'error', 'Only orders that haven''t been accepted yet can be declined.');
  end if;
  return scan_result(true, 'success', 'Order declined. The merchant has been told why.');
end $$;

-- Rider assigned (delivery orders): who is taking it.
create or replace function assign_rider(p_partner uuid, p_order_ref text, p_name text, p_phone text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  rider text := nullif(btrim(coalesce(p_name, '')), '');
  phone text := nullif(btrim(coalesce(p_phone, '')), '');
  n int;
begin
  perform require_warehouse();
  if rider is null then return scan_result(false, 'error', 'Enter the rider''s name.'); end if;
  if phone is null or length(regexp_replace(phone, '\D', '', 'g')) < 7 then
    return scan_result(false, 'error', 'Enter the rider''s phone number.');
  end if;
  update orders set rider_name = left(rider, 80), rider_phone = left(phone, 30), rider_assigned_at = now()
  where partner_id = p_partner and order_ref = p_order_ref
    and status in ('Reserved', 'Picking', 'Packed') and accepted_at is not null
    and coalesce(delivery_method, '') not in ('walk_in', 'own_rider');
  get diagnostics n = row_count;
  if n = 0 then
    return scan_result(false, 'error', 'Accept the order first. Riders are for delivery orders that haven''t left yet.');
  end if;
  return scan_result(true, 'success', 'Rider assigned.');
end $$;

revoke all on function accept_order(uuid, text) from public, anon;
revoke all on function decline_order(uuid, text, text) from public, anon;
revoke all on function assign_rider(uuid, text, text, text) from public, anon;
grant execute on function accept_order(uuid, text) to authenticated;
grant execute on function decline_order(uuid, text, text) to authenticated;
grant execute on function assign_rider(uuid, text, text, text) to authenticated;

-- The pick list only shows orders the warehouse has accepted.
create or replace function pick_list(p_location warehouse_location)
returns table (order_id uuid, partner_id uuid, order_ref text, merchant text, customer text,
               rider order_rider, status order_status, lines int, units int, picked int,
               placed_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_warehouse();
  return query
    select (array_agg(o.id order by o.created_at))[1], o.partner_id, o.order_ref,
           pa.business_name, max(o.customer_name), max(o.rider),
           (case when bool_or(o.status = 'Picking') then 'Picking' else 'Reserved' end)::order_status,
           (count(*) filter (where o.product_id is not null))::int,
           (coalesce(sum(o.quantity) filter (where o.product_id is not null), 0))::int,
           (coalesce(sum(o.picked_qty) filter (where o.product_id is not null), 0))::int, min(o.placed_at)
    from orders o join partners pa on pa.id = o.partner_id
    where o.location = p_location and o.status in ('Reserved', 'Picking') and o.accepted_at is not null
    group by o.partner_id, o.order_ref, pa.business_name
    order by min(o.placed_at);
end $$;

commit;
