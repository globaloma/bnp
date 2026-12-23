-- 0053: only BNP marks an order paid.
--
-- Orders merchants create (dashboard, CSV import) now start unpaid. When BNP
-- confirms the money has arrived, an admin marks the order paid; the order
-- invoice then shows Paid. Online checkouts are still marked paid by the
-- payment webhook (which runs without a signed-in user).
--
-- The guard: a signed-in user who isn't an admin can't set or change
-- payment_status. A new order from them starts 'pending' (shown as Unpaid);
-- on an update the old payment fields are kept. paid_at / paid_marked_by
-- record when and by whom an order was marked paid.

begin;

alter table orders add column if not exists paid_at timestamptz;
alter table orders add column if not exists paid_marked_by uuid references partners (id) on delete set null;

-- Orders already paid keep that, dated when they were placed.
update orders set paid_at = placed_at where payment_status = 'paid' and paid_at is null;

create or replace function orders_payment_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or is_admin() then
    if new.payment_status = 'paid' then
      if tg_op = 'INSERT' or old.payment_status is distinct from 'paid' then
        new.paid_at := coalesce(new.paid_at, now());
      end if;
    else
      new.paid_at := null;
      new.paid_marked_by := null;
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.payment_status := 'pending';
    new.paid_at := null;
    new.paid_marked_by := null;
  else
    new.payment_status := old.payment_status;
    new.paid_at := old.paid_at;
    new.paid_marked_by := old.paid_marked_by;
  end if;
  return new;
end $$;

drop trigger if exists orders_payment_guard on orders;
create trigger orders_payment_guard before insert or update on orders
  for each row execute function orders_payment_guard();

commit;
