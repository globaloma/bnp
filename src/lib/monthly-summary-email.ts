import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendAlertEmail } from "@/lib/notifications";
import { escapeHtml } from "@/lib/spam-guard";
import { naira } from "@/lib/format";
import type { Order } from "@/types/db";
import {
  buildOrderSummaryCsv,
  monthLabel,
  summarizeOrders,
  summaryFileName,
} from "@/lib/order-summary";

// Emails opted-in merchants a summary of last month's orders, once, with the
// full list attached as a CSV. Run by the daily billing cron: the
// order_summary_month marker makes it send each month exactly once, so running
// every day is safe.

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://bnpfulfillment.com";
const LAGOS = "Africa/Lagos";

/** "YYYY-MM" of the current Lagos month. */
function currentMonthKey(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: LAGOS }).slice(0, 7);
}

/** The month just ended, as { key: "YYYY-MM", date: "YYYY-MM-01" }. */
function lastMonth(): { key: string; date: string; startIso: string; endIso: string } {
  const [y, m] = currentMonthKey().split("-").map(Number);
  const prev = new Date(Date.UTC(y, m - 1, 1));
  prev.setUTCMonth(prev.getUTCMonth() - 1);
  const key = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}`;
  const curKey = `${y}-${String(m).padStart(2, "0")}`;
  // Lagos is UTC+1 year-round, so a Lagos month boundary is <key>-01T00:00+01:00.
  return {
    key,
    date: `${key}-01`,
    startIso: new Date(`${key}-01T00:00:00+01:00`).toISOString(),
    endIso: new Date(`${curKey}-01T00:00:00+01:00`).toISOString(),
  };
}

function emailHtml(name: string, label: string, stats: ReturnType<typeof summarizeOrders>): string {
  return `
    <div style="font-family:system-ui,Segoe UI,sans-serif;max-width:560px;">
      <h2 style="color:#0f2a44;font-size:18px;margin:0 0 8px;">Your orders for ${escapeHtml(label)}</h2>
      <div style="color:#455568;font-size:13px;line-height:1.6;">
        Hi ${escapeHtml(name)}, here is your order summary for ${escapeHtml(label)}.
        The full list is attached as a CSV for your records.
        <br/><br/>
        Orders: <strong>${stats.orders}</strong><br/>
        Items: <strong>${stats.items}</strong><br/>
        Units: <strong>${stats.units}</strong><br/>
        Delivered: <strong>${stats.delivered}</strong><br/>
        Total value: <strong>${naira(stats.totalValue)}</strong>
      </div>
      <p style="margin:16px 0 0;">
        <a href="${SITE_URL}/dashboard/orders" style="display:inline-block;background:#e8a020;color:#0f2a44;font-weight:600;font-size:13px;padding:10px 16px;border-radius:6px;text-decoration:none;">View your orders</a>
      </p>
      <p style="color:#8a97a8;font-size:11px;margin:16px 0 0;">
        You're getting this because automatic monthly summaries are on. You can turn them off on your Orders page.
      </p>
    </div>`;
}

export async function sendMonthlyOrderSummaries(): Promise<number> {
  const admin = createAdminClient();
  const { key, date, startIso, endIso } = lastMonth();
  const label = monthLabel(key);

  const { data: merchants } = await admin
    .from("partners")
    .select("id, email, business_name, order_summary_month")
    .eq("role", "merchant")
    .eq("status", "active")
    .eq("monthly_summary_email", true);

  if (!merchants || merchants.length === 0) return 0;

  let sent = 0;
  for (const m of merchants) {
    // Already handled this period.
    if (m.order_summary_month === date) continue;

    const { data: orderRows } = await admin
      .from("orders")
      .select("*")
      .eq("partner_id", m.id)
      .gte("placed_at", startIso)
      .lt("placed_at", endIso);
    const orders = (orderRows ?? []) as Order[];

    // Mark the period done either way, so we don't re-check daily.
    await admin.from("partners").update({ order_summary_month: date }).eq("id", m.id);

    // Nothing to summarise — skip the email but keep the marker.
    if (orders.length === 0 || !m.email) continue;

    const stats = summarizeOrders(orders);
    const csv = buildOrderSummaryCsv(orders, label);
    const ok = await sendAlertEmail({
      to: [m.email],
      subject: `Your BNP order summary for ${label}`,
      html: emailHtml(m.business_name, label, stats),
      attachments: [
        { filename: summaryFileName(key), content: Buffer.from("﻿" + csv, "utf8").toString("base64") },
      ],
    });
    if (ok) sent++;
  }
  return sent;
}
