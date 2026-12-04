"use server";

import { after } from "next/server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendWelcomeEmail } from "@/lib/welcome-email";
import { verifyApprovalToken } from "@/lib/approval-link";

/**
 * Approves a partner straight from the email link, no admin login. The signed
 * token is the authorization, so this runs with the service role. Same effects
 * as the console approve: status -> active, a partner_status_log row, and the
 * one-time welcome email.
 */
export async function approvePartner(formData: FormData) {
  const pid = String(formData.get("pid") ?? "");
  const token = String(formData.get("t") ?? "");

  if (!pid || !verifyApprovalToken(pid, token)) {
    redirect("/approve?error=invalid");
  }

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("partners")
    .update({ status: "active" })
    .eq("id", pid)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (error) redirect("/approve?error=failed");

  // data is null when the row wasn't pending (already approved); treat as done.
  if (data) {
    await admin.from("partner_status_log").insert({
      partner_id: pid,
      status: "active",
      reason: "Approved via email link",
      changed_by: null,
    });
    revalidatePath("/admin/partners");
    after(() => sendWelcomeEmail(pid));
  }

  redirect("/approve?done=1");
}
