import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendQueuedBillingNotices } from "@/lib/billing-email";
import { sendMonthlyOrderSummaries } from "@/lib/monthly-summary-email";
import { reportError } from "@/lib/report-error";

// Daily billing job (vercel.json crons). On the 1st it bills the month just
// ended; every day it pauses Standard accounts with overdue invoices; then it
// sends any queued billing emails. Safe to run more than once a day.
//
// Vercel calls it with "Authorization: Bearer <CRON_SECRET>" when the
// CRON_SECRET environment variable is set; without it the job refuses to run.

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("billing_daily");
  if (error) {
    reportError(new Error(`billing_daily failed: ${error.message}`));
    return NextResponse.json({ error: "Billing run failed" }, { status: 500 });
  }
  const emailed = await sendQueuedBillingNotices();

  // Monthly order summaries to opted-in merchants. Idempotent (per-partner
  // marker), so a failure here must not fail the billing run.
  let summaries = 0;
  try {
    summaries = await sendMonthlyOrderSummaries();
  } catch (err) {
    reportError(err instanceof Error ? err : new Error("monthly summary send failed"));
  }

  return NextResponse.json({ ok: true, result: data, emailed, summaries });
}
