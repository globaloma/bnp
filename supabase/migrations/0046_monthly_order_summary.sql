-- ---------------------------------------------------------------------------
-- Monthly order summary for merchants.
--
-- Merchants can download a summary of a month's orders from their dashboard at
-- any time. They can also opt in to receiving last month's summary by email,
-- automatically, on the 1st of each month (sent by the daily billing cron,
-- alongside the invoice run).
--
--   * monthly_summary_email: the opt-in. A merchant toggles their own, so it
--     gets a column-level UPDATE grant like the other settings fields (0017).
--   * order_summary_month: server-only marker of the last period emailed, so
--     the daily cron sends each month's summary exactly once. Not granted to
--     merchants; only the service-role client writes it.
-- ---------------------------------------------------------------------------

begin;

alter table partners add column if not exists monthly_summary_email boolean not null default false;
alter table partners add column if not exists order_summary_month date;

grant update (monthly_summary_email) on partners to authenticated;

commit;
