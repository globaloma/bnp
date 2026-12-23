-- 0052: monthly invoice VAT, Standard delivery fees back on the invoice,
-- and BNP Dispatch priced by area (the 2026 Abuja price list).
--
-- 1. VAT. Standard monthly invoices add VAT (7.5%) on BNP's own charges:
--    storage, the fulfillment fee and restock fees. Delivery fees are passed
--    through at cost and carry no VAT. Invoices already issued keep their
--    totals; vat_amount is 0 on them.
-- 2. Delivery. Since 0041 the Standard invoice left out the BNP delivery fees
--    on merchant-billed orders, though the running statement showed them.
--    They are billed again: fees on merchant-billed orders dispatched in the
--    month, not already charged to the wallet.
-- 3. Areas. dispatch_zones rows are now areas (Maitama, Gwarinpa, ...), each
--    with its own price. coverage holds the price-list group (Zone A or B).
--    The old Abuja Zone 1-3 rows are switched off; past orders keep the name
--    they were placed with. Zone C areas aren't covered, so they aren't listed.

begin;

alter table billing_settings add column if not exists vat_rate numeric(6,4) not null default 0.075
  check (vat_rate >= 0 and vat_rate < 1);
alter table invoices add column if not exists vat_amount numeric(14,2) not null default 0;

create or replace function run_monthly_billing(p_period date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s billing_settings;
  p partners;
  sales numeric;
  storage numeric;
  fee numeric;
  restock numeric;
  delivery numeric;
  vat numeric;
  inv invoices;
  invoiced int := 0;
  pending int := 0;
  start_ts timestamptz;
  month_end timestamptz;
begin
  select * into s from billing_settings;
  if p_period is null or p_period <> date_trunc('month', p_period)::date then
    raise exception 'Give the first day of a month.';
  end if;
  if not billing_started(p_period) then
    return jsonb_build_object('skipped', 'Billing starts with ' || to_char(s.start_month, 'FMMonth YYYY'));
  end if;
  if p_period >= lagos_month() then
    raise exception 'That month has not finished yet.';
  end if;
  start_ts := (p_period::timestamp at time zone 'Africa/Lagos');
  month_end := ((p_period + interval '1 month')::timestamp at time zone 'Africa/Lagos');

  for p in select * from partners where role = 'merchant' and status = 'active' loop
    if p.plan_type = 'standard' then
      if exists (select 1 from invoices where partner_id = p.id and period = p_period) then continue; end if;
      -- Storage: per crate, with any pallet space still billed on the m² rate (0042).
      storage := round(
        p.storage_crates * s.std_crate_rate
        + greatest(0, p.storage_sqm - p.storage_crates * s.crate_m2) * s.storage_rate,
        2);
      select coalesce(sum(line_goods_value(o)), 0) into sales
      from orders o
      where o.partner_id = p.id
        and o.delivered_at >= start_ts
        and o.delivered_at < month_end
        and not exists (select 1 from billing_charges c where c.order_line_id = o.id);
      fee := round(sales * s.standard_rate, 2);

      -- Restock add-on (0041).
      restock := 0;
      if p.standard_restock_enabled then
        select coalesce(sum(standard_restock_fee(shipment.units)), 0) into restock
        from (
          select coalesce(sum(idl.received_qty), 0)::integer as units
          from inbound_deliveries d
          left join inbound_delivery_lines idl on idl.delivery_id = d.id
          where d.partner_id = p.id and d.status = 'received'
            and d.received_at >= start_ts and d.received_at < month_end
            and exists (
              select 1 from inbound_deliveries e
              where e.partner_id = p.id and e.status = 'received' and e.received_at < d.received_at
            )
          group by d.id
        ) shipment;
      end if;

      -- BNP delivery on merchant-billed orders dispatched this month.
      select coalesce(sum(o.delivery_fee), 0) into delivery
      from orders o
      where o.partner_id = p.id
        and o.delivery_billed_to = 'merchant'
        and coalesce(o.delivery_fee, 0) > 0
        and o.dispatched_at >= start_ts
        and o.dispatched_at < month_end
        and not exists (select 1 from billing_charges c where c.delivery_line_id = o.id);

      vat := round((storage + fee + restock) * s.vat_rate, 2);

      if storage + fee + restock + delivery <= 0 then continue; end if;
      insert into invoices (partner_id, period, storage_sqm, storage_amount, sales_value,
                            fulfillment_rate, fulfillment_amount, restock_amount, delivery_amount,
                            vat_amount, total, due_at)
      values (p.id, p_period, p.storage_sqm, storage, sales, s.standard_rate, fee, restock, delivery,
              vat, storage + fee + restock + delivery + vat, now() + make_interval(days => s.grace_days))
      returning * into inv;
      insert into billing_notices (partner_id, kind, payload)
      values (p.id, 'invoice_issued', jsonb_build_object('invoice_id', inv.id, 'number', inv.number,
              'total', inv.total, 'due_at', inv.due_at, 'period', p_period));
      invoiced := invoiced + 1;
    else
      -- Enterprise: build a pending invoice for admin review (no wallet charge).
      if exists (select 1 from invoices where partner_id = p.id and period = p_period) then continue; end if;
      perform build_enterprise_invoice(p.id, p_period);
      pending := pending + 1;
    end if;
  end loop;

  return jsonb_build_object('period', p_period, 'invoices', invoiced, 'pending_enterprise', pending, 'charges', 0);
end $$;
revoke all on function run_monthly_billing(date) from public, anon, authenticated;
grant execute on function run_monthly_billing(date) to service_role;

-- Areas from the BNP Fulfilment Centre price list for delivery, 2026.
update dispatch_zones set active = false
 where hub = 'Abuja' and name in ('Abuja Zone 1', 'Abuja Zone 2', 'Abuja Zone 3');

insert into dispatch_zones (hub, name, coverage, rate, note, sort, active)
select 'Abuja', a.name, a.zone, a.rate,
       case when a.zone = 'Zone B'
            then 'Price can vary with the exact drop-off. We confirm it before delivery.' end,
       a.sort, true
from (values
  ('Maitama', 'Zone A', 4000, 1), ('Garki', 'Zone A', 4500, 2), ('Wuye', 'Zone A', 4000, 3),
  ('CBD', 'Zone A', 4500, 4), ('Asokoro', 'Zone A', 6000, 5), ('Utako', 'Zone A', 4000, 6),
  ('Lifecamp', 'Zone A', 4500, 7), ('Jahi', 'Zone A', 4500, 8), ('Wuse', 'Zone A', 4000, 9),
  ('Jabi', 'Zone A', 4000, 10), ('Durumi', 'Zone A', 5500, 11), ('Mabushi', 'Zone A', 4000, 12),
  ('Berger', 'Zone A', 4000, 13), ('Gudu', 'Zone A', 5500, 14), ('Wuse 2', 'Zone A', 4000, 15),
  ('Apo', 'Zone A', 5500, 16),
  ('Gwarinpa', 'Zone B', 5500, 17), ('Katampe', 'Zone B', 5500, 18),
  ('Katampe Extension', 'Zone B', 5500, 19), ('Kado', 'Zone B', 5500, 20), ('Lugbe', 'Zone B', 7000, 21),
  ('Dutse', 'Zone B', 7500, 22), ('Galadimawa', 'Zone B', 5500, 23), ('Lokogoma', 'Zone B', 5500, 24),
  ('Karu', 'Zone B', 6700, 25), ('Mararaba', 'Zone B', 6700, 26), ('Mpape', 'Zone B', 6700, 27),
  ('Galadima', 'Zone B', 6000, 28), ('Guzape', 'Zone B', 6000, 29), ('Dawaki', 'Zone B', 5700, 30),
  ('Kubwa', 'Zone B', 8500, 31), ('Nyanya', 'Zone B', 6500, 32)
) as a(name, zone, rate, sort)
on conflict (hub, name) do update
  set coverage = excluded.coverage, rate = excluded.rate, note = excluded.note,
      sort = excluded.sort, active = true;

commit;
