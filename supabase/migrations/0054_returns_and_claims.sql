-- 0054: returns put stock back, returned orders can go out again, and
-- claims are decided by BNP.
--
-- 1. Restock on Returned. Only the warehouse (FC or admin) marks an order
--    line Returned; merchants can't. Every unit that hasn't already come
--    back (by the Returns scan station) goes back on hand straight away, as
--    good stock. returned_qty records it, so the scan
--    station can't add the same units twice.
-- 2. After a return. A Returned line can be sent out again (Dispatched) or
--    corrected to Delivered. The units that came back as good leave on-hand
--    again and returned_qty goes back to 0. Units already in quarantine as
--    damaged stay there.
-- 3. resend_returned_order: warehouse staff send a returned order out again.
-- 4. Claims. returns rows are the merchant's claims. They get a type, and a
--    decision (Approved / Rejected / Resolved) with a note, set only by
--    admins through decide_claim. Merchants file; BNP decides.

begin;

-- 1 and 2 -------------------------------------------------------------------
create or replace function orders_return_restock() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  prev_source text := coalesce(current_setting('bnp.stock_source', true), '');
  back int;
  prod products;
begin
  if new.product_id is null or new.status is not distinct from old.status then
    return null;
  end if;

  if new.status = 'Returned' then
    back := new.quantity - new.returned_qty - new.returned_damaged_qty;
    if back <= 0 then return null; end if;
    perform set_config('bnp.stock_source', 'scan', true);
    update orders set returned_qty = returned_qty + back where id = new.id;
    update products set on_hand = on_hand + back where id = new.product_id returning * into prod;
    perform set_config('bnp.stock_source', prev_source, true);
    insert into stock_movements
      (product_id, partner_id, movement, on_hand_change, on_hand_after, allocated_after, order_ref, note, actor_id)
    values
      (prod.id, prod.partner_id, 'return', back, prod.on_hand, prod.allocated, new.order_ref,
       back || ' back in stock: order marked Returned', auth.uid());

  elsif old.status = 'Returned' and new.status in ('Dispatched', 'Delivered') and old.returned_qty > 0 then
    back := old.returned_qty;
    perform set_config('bnp.stock_source', 'scan', true);
    update orders set returned_qty = 0 where id = new.id;
    update products set on_hand = on_hand - back where id = new.product_id returning * into prod;
    perform set_config('bnp.stock_source', prev_source, true);
    insert into stock_movements
      (product_id, partner_id, movement, on_hand_change, on_hand_after, allocated_after, order_ref, note, actor_id)
    values
      (prod.id, prod.partner_id, 'return', -back, prod.on_hand, prod.allocated, new.order_ref,
       back || ' out again: returned order ' ||
       case when new.status = 'Dispatched' then 'sent out again' else 'marked Delivered' end, auth.uid());
  end if;
  return null;
end $$;

drop trigger if exists orders_return_restock on orders;
create trigger orders_return_restock after update of status on orders
  for each row execute function orders_return_restock();

-- Only the warehouse (FC staff or an admin) marks an order Returned, or moves
-- a returned order on: it changes the merchant's stock. Merchants can't.
create or replace function orders_return_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status
     and (new.status = 'Returned' or old.status = 'Returned')
     and auth.uid() is not null
     and not (is_fulfillment_center() or is_admin()) then
    raise exception 'Only the warehouse can mark an order returned.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists orders_return_guard on orders;
create trigger orders_return_guard before update of status on orders
  for each row execute function orders_return_guard();

-- Orders already Returned: put back what the scan station hadn't.
do $$
declare
  r record;
  prod products;
begin
  perform set_config('bnp.stock_source', 'scan', true);
  for r in
    select id, product_id, order_ref, quantity - returned_qty - returned_damaged_qty as back
    from orders
    where status = 'Returned' and product_id is not null
      and quantity - returned_qty - returned_damaged_qty > 0
  loop
    update orders set returned_qty = returned_qty + r.back where id = r.id;
    update products set on_hand = on_hand + r.back where id = r.product_id returning * into prod;
    insert into stock_movements
      (product_id, partner_id, movement, on_hand_change, on_hand_after, allocated_after, order_ref, note)
    values
      (prod.id, prod.partner_id, 'return', r.back, prod.on_hand, prod.allocated, r.order_ref,
       r.back || ' back in stock: returned order (0054)');
  end loop;
  perform set_config('bnp.stock_source', '', true);
end $$;

-- 3 -------------------------------------------------------------------------
create or replace function resend_returned_order(p_partner uuid, p_order_ref text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  n int;
begin
  perform require_warehouse();
  perform set_config('bnp.stock_source', 'scan', true);
  update orders
     set status = 'Dispatched', delivery_progress = null
   where partner_id = p_partner and order_ref = p_order_ref and status = 'Returned';
  get diagnostics n = row_count;
  perform set_config('bnp.stock_source', '', true);
  if n = 0 then
    return scan_result(false, 'error', 'Only a returned order can be sent out again.');
  end if;
  return scan_result(true, 'success', p_order_ref || ' sent out again.');
end $$;
revoke all on function resend_returned_order(uuid, text) from public, anon;
grant execute on function resend_returned_order(uuid, text) to authenticated;

-- 4 -------------------------------------------------------------------------
alter table returns add column if not exists kind text not null default 'other'
  check (kind in ('damaged', 'missing', 'wrong_item', 'lost', 'other'));
alter table returns add column if not exists decision_note text
  check (decision_note is null or length(decision_note) <= 500);
alter table returns add column if not exists decided_at timestamptz;
alter table returns add column if not exists decided_by uuid references partners (id) on delete set null;

drop policy if exists "returns read admin" on returns;
create policy "returns read admin" on returns for select using (is_admin());

-- Merchants can only file a claim as Under Review, never decide it.
create or replace function returns_filing_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not is_admin() then
    new.status := 'Under Review';
    new.decision_note := null;
    new.decided_at := null;
    new.decided_by := null;
  end if;
  return new;
end $$;
drop trigger if exists returns_filing_guard on returns;
create trigger returns_filing_guard before insert on returns
  for each row execute function returns_filing_guard();

create or replace function decide_claim(p_claim uuid, p_status return_status, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c returns;
begin
  if not is_admin() then
    raise exception 'Only an admin can decide a claim.' using errcode = 'P0001';
  end if;
  if p_status not in ('Approved', 'Rejected', 'Resolved') then
    raise exception 'Choose Approved, Rejected or Resolved.' using errcode = 'P0001';
  end if;
  if p_status = 'Rejected' and length(btrim(coalesce(p_note, ''))) < 3 then
    raise exception 'Say why the claim is rejected.' using errcode = 'P0001';
  end if;
  update returns
     set status = p_status, decision_note = nullif(btrim(p_note), ''), decided_at = now(), decided_by = auth.uid()
   where id = p_claim
  returning * into c;
  if c.id is null then
    raise exception 'Claim not found.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('id', c.id, 'partner_id', c.partner_id, 'return_ref', c.return_ref, 'status', c.status);
end $$;
revoke all on function decide_claim(uuid, return_status, text) from public, anon;
grant execute on function decide_claim(uuid, return_status, text) to authenticated;

commit;
