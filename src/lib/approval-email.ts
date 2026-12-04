import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAdminEmails, sendAlertEmail } from "@/lib/notifications";
import { escapeHtml } from "@/lib/spam-guard";
import { signApprovalToken } from "@/lib/approval-link";
import { company } from "@/lib/site-content";

// Tells the team when a partner has confirmed their email and is sitting in
// `pending`, so someone approves them (status -> active) from /admin/partners.
//
// notifyPendingApprovalOnce() is the entry point: it claims a one-time flag
// (partners.approval_notified_at) so the mail goes out exactly once, however
// many times the merchant signs in while waiting. It's driven from the
// sign-in action, where a successful sign-in proves the email is confirmed.

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://bnpfulfillment.com";

const TEAM =
  process.env.APPLICATION_TO_EMAIL?.split(",")
    .map((email) => email.trim())
    .filter(Boolean) ?? [company.email];

/**
 * Claims partners.approval_notified_at for this user and, if the claim
 * succeeds (still pending and not yet notified), emails the team/admins. If
 * the email can't be sent, the claim is released so a later sign-in retries.
 */
export async function notifyPendingApprovalOnce(userId: string): Promise<void> {
  const admin = createAdminClient();
  const { data: partner } = await admin
    .from("partners")
    .update({ approval_notified_at: new Date().toISOString() })
    .eq("id", userId)
    .eq("status", "pending")
    .is("approval_notified_at", null)
    .select("business_name, contact_name, email, phone, role, plan_type")
    .maybeSingle();
  if (!partner) return; // not pending, or already notified

  const sent = await notifyPendingApproval({
    id: userId,
    businessName: partner.business_name ?? "New partner",
    contactName: partner.contact_name,
    email: partner.email,
    phone: partner.phone,
    role: partner.role === "fulfillment_center" ? "fulfillment_center" : "merchant",
    plan: partner.role === "fulfillment_center" ? undefined : partner.plan_type,
  });

  if (!sent) {
    await admin.from("partners").update({ approval_notified_at: null }).eq("id", userId);
  }
}

export async function notifyPendingApproval(params: {
  id: string;
  businessName: string;
  contactName?: string | null;
  email?: string | null;
  phone?: string | null;
  role: "merchant" | "fulfillment_center";
  plan?: string | null;
}): Promise<boolean> {
  // The fixed team inbox plus any live admin accounts, de-duplicated, so the
  // mail still lands if APPLICATION_TO_EMAIL isn't configured.
  const to = Array.from(new Set([...TEAM, ...(await getAdminEmails())]));
  if (to.length === 0) return false;

  const kind = params.role === "fulfillment_center" ? "fulfillment center" : "merchant";
  const safeName = params.businessName.replace(/[\r\n]+/g, " ");
  const planLabel =
    params.role === "merchant" && params.plan
      ? params.plan.charAt(0).toUpperCase() + params.plan.slice(1)
      : null;

  const detail = (label: string, value?: string | null) =>
    value
      ? `<tr><td style="padding:5px 14px 5px 0;color:#8a97a8;font-size:13px;">${label}</td><td style="padding:5px 0;color:#0f2a44;font-size:13px;font-weight:600;">${escapeHtml(value)}</td></tr>`
      : "";

  const approveUrl = `${SITE_URL}/approve?pid=${encodeURIComponent(params.id)}&t=${encodeURIComponent(
    signApprovalToken(params.id),
  )}`;

  return sendAlertEmail({
    to,
    ...(params.email ? { replyTo: params.email } : {}),
    subject: `New ${kind} to approve: ${safeName}`,
    html: `
      <div style="font-family:system-ui,Segoe UI,sans-serif;max-width:560px;">
        <h2 style="color:#0f2a44;font-size:18px;margin:0 0 4px;">A new ${kind} is waiting for approval</h2>
        <p style="color:#455568;font-size:13px;line-height:1.5;margin:0 0 14px;">
          ${escapeHtml(safeName)} just signed up and is sitting in <strong>pending</strong>. Review their details and approve the account to give them access.
        </p>
        <table style="border-collapse:collapse;margin:0 0 16px;">
          ${detail("Business", safeName)}
          ${detail("Contact", params.contactName)}
          ${detail("Email", params.email)}
          ${detail("Phone", params.phone)}
          ${detail("Plan", planLabel)}
        </table>
        <p style="margin:0 0 10px;">
          <a href="${approveUrl}" style="display:inline-block;background:#e8a020;color:#0f2a44;font-weight:700;font-size:14px;padding:11px 20px;border-radius:6px;text-decoration:none;">Approve ${escapeHtml(safeName)}</a>
        </p>
        <p style="margin:0;color:#8a97a8;font-size:12px;line-height:1.5;">
          One click approves the account and emails them a welcome. Prefer to look first?
          <a href="${SITE_URL}/admin/partners" style="color:#1f6f7c;">Open the admin console</a>.
        </p>
      </div>
    `,
  });
}
