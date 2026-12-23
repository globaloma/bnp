-- ---------------------------------------------------------------------------
-- One-tap picking.
--
-- The scan flow (0024: scan a bin, then each item) is accurate but slow, and
-- staff have to find and scan two codes per item. pick_from_bins does the same
-- bookkeeping without the scans: the system already knows which bins hold each
-- product, so it takes the units from those bins itself.
--
--   * Picks one line (p_product) or every outstanding line of an order.
--   * Starts picking first if the order is still Reserved.
--   * Takes units from the product's bins at the order's warehouse, fullest
--     bin first, exactly as pick_scan does: bin_stock goes down, picked_qty
--     goes up, and a 'pick' stock movement is logged per bin.
--   * All or nothing: if the bins don't hold enough, nothing is picked and
--     the message says what to put away first.
--   * When every line is picked the order becomes Packed, like the last scan.
--
-- Only warehouse staff and admins may call it (require_warehouse). The pause
-- guard (orders_pause_guard) still stops picking for a paused merchant.
-- ---------------------------------------------------------------------------

begin;

create or replace function pick_from_bins(p_partner uuid, p_order_ref text, p_product uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  ln orders;
  prod products;
  held record;
  remaining int;
  take int;
  in_bins int;
  total_left int;
  picked_now int := 0;
begin
  perform require_warehouse();

  if not exists (select 1 from orders where partner_id = p_partner and order_ref = p_order_ref
                 and status in ('Reserved', 'Picking')) then
    return scan_result(false, 'error', 'This order is not waiting to be picked.');
  end if;

  -- Start picking if it hasn't started (locks the order for the merchant).
  perform set_config('bnp.stock_source', 'scan', true);
  update orders set status = 'Picking'
  where partner_id = p_partner and order_ref = p_order_ref and status = 'Reserved';
  perform set_config('bnp.stock_source', '', true);

  for ln in
    select * from orders
    where partner_id = p_partner and order_ref = p_order_ref and status = 'Picking'
      and product_id is not null and picked_qty < quantity
      and (p_product is null or product_id = p_product)
    order by created_at
    for update
  loop
    select * into prod from products where id = ln.product_id;
    remaining := ln.quantity - ln.picked_qty;

    select coalesce(sum(bs.quantity), 0) into in_bins
    from bin_stock bs join bins b on b.id = bs.bin_id
    where bs.product_id = ln.product_id and b.location = ln.location and b.active;
    if in_bins < remaining then
      raise exception '% needs % more but its bins at % hold %. Put the stock away into a bin first.',
        product_label(prod), remaining, ln.location, in_bins using errcode = 'P0001';
    end if;

    for held in
      select bs.bin_id, bs.quantity, b.code
      from bin_stock bs join bins b on b.id = bs.bin_id
      where bs.product_id = ln.product_id and b.location = ln.location and b.active and bs.quantity > 0
      order by bs.quantity desc, b.code
      for update of bs
    loop
      exit when remaining = 0;
      take := least(remaining, held.quantity);
      update bin_stock set quantity = quantity - take, updated_at = now() where bin_id = held.bin_id;
      insert into stock_movements
        (product_id, partner_id, movement, on_hand_change, on_hand_after, allocated_after,
         order_ref, from_bin, note, actor_id)
      values
        (prod.id, prod.partner_id, 'pick', 0, prod.on_hand, prod.allocated, p_order_ref, held.bin_id,
         take || ' from ' || held.code || ' (one-tap)', auth.uid());
      remaining := remaining - take;
      picked_now := picked_now + take;
    end loop;

    perform set_config('bnp.stock_source', 'scan', true);
    update orders set picked_qty = quantity where id = ln.id;
    perform set_config('bnp.stock_source', '', true);
  end loop;

  select coalesce(sum(quantity - picked_qty), 0) into total_left
  from orders where partner_id = p_partner and order_ref = p_order_ref and status = 'Picking'
    and product_id is not null;

  if total_left = 0 then
    perform set_config('bnp.stock_source', 'scan', true);
    update orders set status = 'Packed'
    where partner_id = p_partner and order_ref = p_order_ref and status = 'Picking';
    perform set_config('bnp.stock_source', '', true);
    return scan_result(true, 'success', 'Order picked. Print the package label and pack it.',
      jsonb_build_object('complete', true, 'picked', picked_now,
                         'package', package_code(p_partner, p_order_ref)));
  end if;

  return scan_result(true, 'success',
    case when picked_now = 0 then 'Nothing left to pick on that line.' else 'Picked ' || picked_now || '.' end,
    jsonb_build_object('complete', false, 'picked', picked_now));
end $$;

revoke all on function pick_from_bins(uuid, text, uuid) from public, anon;
grant execute on function pick_from_bins(uuid, text, uuid) to authenticated;

commit;
