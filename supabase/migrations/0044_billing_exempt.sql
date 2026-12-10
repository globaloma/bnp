-- ---------------------------------------------------------------------------
-- Per-account billing exemption.
--
-- Some accounts are BNP's own (e.g. BOXNPACK). They should keep operating
-- normally — create orders, receive stock, use the full dashboard — even
-- when an invoice is outstanding, instead of being paused like a third-party
-- merchant. `billing_exempt` marks such an account:
--
--   * lock_overdue_accounts() never locks it, so billing_locked stays false
--     and every billing_locked-gated path (new orders, inbound stock,
--     storefront checkout) keeps working.
--   * The order and inbound lock triggers also skip it, as a belt-and-braces
--     guard in case billing_locked is ever set by hand.
--
-- Invoices are still issued for exempt accounts (so the records exist); they
-- simply never cause a lock. This does not change billing for anyone else.
-- ---------------------------------------------------------------------------

begin;

alter table partners add column if not exists billing_exempt boolean not null default false;

-- Locks Standard accounts whose invoice is past due — but never exempt ones.
create or replace function lock_overdue_accounts()
returns integer language plpgsql security definer set search_path = public as $$
declare
  r record;
  n int := 0;
begin
  for r in
    select distinct i.partner_id from invoices i join partners p on p.id = i.partner_id
    where i.status = 'unpaid' and i.due_at < now()
      and not p.billing_locked and not p.billing_exempt
  loop
    update partners set billing_locked = true where id = r.partner_id;
    insert into billing_notices (partner_id, kind, payload)
    select r.partner_id, 'account_locked',
           jsonb_build_object('total', sum(total), 'count', count(*))
    from invoices where partner_id = r.partner_id and status = 'unpaid';
    n := n + 1;
  end loop;
  return n;
end $$;

-- Standard, overdue invoice: no new orders — unless the account is exempt.
create or replace function orders_billing_lock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from partners where id = new.partner_id
             and billing_locked and not billing_exempt) then
    raise exception 'This account is paused until an overdue invoice is paid.' using errcode = 'P0001';
  end if;
  return new;
end $$;

create or replace function inbound_billing_lock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.announced and exists (select 1 from partners where id = new.partner_id
                               and billing_locked and not billing_exempt) then
    raise exception 'This account is paused until an overdue invoice is paid.' using errcode = 'P0001';
  end if;
  return new;
end $$;

commit;
