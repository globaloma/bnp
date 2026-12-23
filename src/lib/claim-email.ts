import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendAlertEmail } from "@/lib/notifications";
import { escapeHtml } from "@/lib/spam-guard";
import { company } from "@/lib/site-content";
import { CLAIM_KINDS } from "@/types/db";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://bnpfulfillment.com";

const kindLabel = (k: string) => CLAIM_KINDS.find((c) => c.value === k)?.label ?? "Claim";

function wrap(title: string, body: string, href: string, button: string) {
  return `
    <div style="font-family:system-ui,Segoe UI,sans-serif;max-width:560px;">
      <h2 style="color:#0f2a44;font-size:18px;margin:0 0 10px;">${title}</h2>
      ${body}
      <p style="margin:16px 0 0;">
        <a href="${href}" style="display:inline-block;background:#e8a020;color:#0f2a44;font-weight:600;font-size:13px;padding:10px 16px;border-radius:6px;text-decoration:none;">${button}</a>
      </p>
    </div>`;
}

/** Tells BNP's admins a merchant filed a claim, so someone reviews it. */
export async function emailClaimFiled(claimId: string): Promise<void> {
  const admin = createAdminClient();
  const { data: c } = await admin
    .from("returns")
    .select("return_ref, order_ref, product_name, reason, kind, partner:partners!returns_partner_id_fkey(business_name)")
    .eq("id", claimId)
    .maybeSingle();
  if (!c) return;
  const { data: admins } = await admin.from("partners").select("email").eq("is_admin", true);
  const to = [...new Set([company.email, ...(admins ?? []).map((a) => a.email).filter(Boolean)])] as string[];
  const merchant = (c.partner as unknown as { business_name: string } | null)?.business_name ?? "A merchant";

  await sendAlertEmail({
    to,
    subject: `New claim ${c.return_ref} from ${merchant}: ${kindLabel(c.kind)}`,
    html: wrap(
      `New claim to review: ${escapeHtml(c.return_ref)}`,
      `<p style="color:#455568;font-size:13px;line-height:1.5;margin:0 0 8px;">
         <strong style="color:#0f2a44;">${escapeHtml(merchant)}</strong> filed a claim on order
         ${escapeHtml(c.order_ref ?? "")}${c.product_name ? ` (${escapeHtml(c.product_name)})` : ""}.
       </p>
       <p style="color:#0f2a44;font-size:13px;margin:0 0 4px;"><strong>${escapeHtml(kindLabel(c.kind))}</strong></p>
       <p style="color:#455568;font-size:13px;line-height:1.5;margin:0;">${escapeHtml(c.reason)}</p>`,
      `${SITE_URL}/admin/claims`,
      "Review the claim",
    ),
  });
}

/** Tells the merchant what BNP decided on their claim. */
export async function emailClaimDecided(claimId: string): Promise<void> {
  const admin = createAdminClient();
  const { data: c } = await admin
    .from("returns")
    .select("return_ref, order_ref, status, decision_note, kind, partner:partners!returns_partner_id_fkey(email, business_name)")
    .eq("id", claimId)
    .maybeSingle();
  const partner = c?.partner as unknown as { email: string | null; business_name: string } | null;
  if (!c || !partner?.email) return;

  const verdict =
    c.status === "Approved" ? "approved" : c.status === "Rejected" ? "not approved" : "resolved";
  await sendAlertEmail({
    to: [partner.email],
    replyTo: company.email,
    subject: `Your claim ${c.return_ref} was ${verdict}`,
    html: wrap(
      `Claim ${escapeHtml(c.return_ref)} ${verdict}`,
      `<p style="color:#455568;font-size:13px;line-height:1.5;margin:0 0 8px;">
         Hi ${escapeHtml(partner.business_name)}, we've reviewed your claim on order ${escapeHtml(c.order_ref ?? "")}
         (${escapeHtml(kindLabel(c.kind))}).
       </p>
       ${c.decision_note ? `<p style="color:#0f2a44;font-size:13px;line-height:1.5;margin:0;"><strong>Our note:</strong> ${escapeHtml(c.decision_note)}</p>` : ""}`,
      `${SITE_URL}/dashboard/returns`,
      "See your claims",
    ),
  });
}
