-- ---------------------------------------------------------------------------
-- Approved stock removals also come out of the bins.
--
-- decide_adjustment (0025) applied an approved 'manual' change to on-hand
-- only. Additions are fine that way: the extra units show up in the putaway
-- queue (on-hand minus binned minus picked) to be put into a bin. Removals
-- were not: on-hand went down but the bin kept its count, so bins ended up
-- holding more than the warehouse (BOXNPACK's A01, A02 and A15 were 178, 68
-- and 182 over after approved "Excess Stock" / "Sold out" changes; corrected
-- by hand on 2026-12-23).
--
-- Now an approved removal takes the units from stock that's in no bin first,
-- then from the product's bins, fullest first, logging one movement per bin.
-- Count and quarantine approvals are unchanged (a count sets its bin
-- directly; quarantined units are never in a bin).
-- ---------------------------------------------------------------------------

begin;

create or replace function decide_adjustment(p_adjustment uuid, p_approve boolean,
                                             p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a stock_adjustments;
  prod products;
  bin_code text;
  delta_onhand int := 0;
  binned int;
  picked int;
  to_take int;
  take int;
  held record;
  taken_from text := '';
begin
  if not is_supervisor() then
    return scan_result(false, 'error', 'Only a supervisor can approve stock changes.');
  end if;
  select * into a from stock_adjustments where id = p_adjustment for update;
  if a.id is null then return scan_result(false, 'error', 'Request not found.'); end if;
  if a.status <> 'pending' then return scan_result(false, 'error', 'Already ' || a.status || '.'); end if;

  if not p_approve then
    update stock_adjustments
    set status = 'rejected', decided_by = auth.uid(), decided_at = now(),
        decision_note = nullif(btrim(coalesce(p_note, '')), '')
    where id = a.id;
    return scan_result(true, 'success', 'Rejected. Stock is unchanged.');
  end if;

  select * into prod from products where id = a.product_id for update;
  perform set_config('bnp.stock_source', 'scan', true);

  if a.kind = 'count' then
    -- The bin may have changed since the count; apply the counted number.
    select b.code into bin_code from bins b where b.id = a.bin_id;
    update bin_stock set quantity = a.counted_qty, updated_at = now()
    where bin_id = a.bin_id and product_id = a.product_id;
    delta_onhand := a.change;
  elsif a.kind = 'manual' then
    delta_onhand := a.change;
  else
    if -a.change > prod.quarantined then
      perform set_config('bnp.stock_source', '', true);
      return scan_result(false, 'error', 'Only ' || prod.quarantined || ' left in quarantine.');
    end if;
    update products set quarantined = quarantined + a.change where id = prod.id returning * into prod;
    if a.to_stock then delta_onhand := -a.change; end if;
  end if;

  if prod.on_hand + delta_onhand < 0 then
    perform set_config('bnp.stock_source', '', true);
    return scan_result(false, 'error', 'That would take on-hand below zero.');
  end if;

  -- A manual removal leaves the building: take it from unbinned stock first,
  -- then from the bins (fullest first), so bins never hold more than on-hand.
  if a.kind = 'manual' and a.change < 0 then
    select coalesce(sum(bs.quantity), 0) into binned from bin_stock bs where bs.product_id = prod.id;
    select coalesce(sum(o.picked_qty), 0) into picked from orders o
    where o.product_id = prod.id and o.status in ('Picking', 'Packed');
    to_take := greatest(0, -a.change - greatest(0, prod.on_hand - binned - picked));
    for held in
      select bs.bin_id, bs.quantity, b.code
      from bin_stock bs join bins b on b.id = bs.bin_id
      where bs.product_id = prod.id and bs.quantity > 0
      order by bs.quantity desc, b.code
      for update of bs
    loop
      exit when to_take = 0;
      take := least(to_take, held.quantity);
      update bin_stock set quantity = quantity - take, updated_at = now() where bin_id = held.bin_id;
      taken_from := taken_from || case when taken_from = '' then '' else ', ' end || take || ' from ' || held.code;
      to_take := to_take - take;
    end loop;
  end if;

  update products set on_hand = on_hand + delta_onhand where id = prod.id returning * into prod;
  perform set_config('bnp.stock_source', '', true);

  update stock_adjustments
  set status = 'approved', decided_by = auth.uid(), decided_at = now(),
      decision_note = nullif(btrim(coalesce(p_note, '')), '')
  where id = a.id;

  insert into stock_movements
    (product_id, partner_id, movement, on_hand_change, on_hand_after, allocated_after,
     from_bin, note, actor_id)
  values
    (prod.id, prod.partner_id, 'adjustment', delta_onhand, prod.on_hand, prod.allocated, a.bin_id,
     case a.kind
       when 'count' then 'Count of ' || coalesce(bin_code, 'bin') || ' approved: ' || a.expected_qty || ' to ' || a.counted_qty
       when 'manual' then 'Approved change: ' || a.reason
         || case when taken_from <> '' then ' (' || taken_from || ')' else '' end
       else case when a.to_stock then 'Back to stock from quarantine' else 'Written off from quarantine' end
     end,
     auth.uid());

  return scan_result(true, 'success',
    case when prod.on_hand < prod.allocated
      then 'Approved. On-hand is now below what open orders need; check those orders.'
      else 'Approved. Stock updated.' end);
end $$;

commit;
