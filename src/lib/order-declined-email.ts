import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendAlertEmail } from "@/lib/notifications";
import { escapeHtml } from "@/lib/spam-guard";
import { company } from "@/lib/site-content";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://bnpfulfillment.com";

/** Tells the merchant the warehouse declined an order, and why. Its stock is back on their shelf. */
export async function emailOrderDeclined(partnerId: string, orderRef: string): Promise<void> {
  const admin = createAdminClient();
  const [{ data: partner }, { data: lines }] = await Promise.all([
    admin.from("partners").select("email, business_name").eq("id", partnerId).maybeSingle(),
    admin
      .from("orders")
      .select("customer_name, product_name, quantity, declined_reason")
      .eq("partner_id", partnerId)
      .eq("order_ref", orderRef)
      .not("declined_at", "is", null),
  ]);
  if (!partner?.email || !lines?.length) return;

  const reason = lines[0].declined_reason ?? "No reason given";
  const items = lines
    .map((l) => `<li>${escapeHtml(String(l.quantity))} × ${escapeHtml(l.product_name)}</li>`)
    .join("");

  await sendAlertEmail({
    to: [partner.email],
    replyTo: company.email,
    subject: `Order declined: ${orderRef} for ${lines[0].customer_name}`,
    html: `
      <div style="font-family:system-ui,Segoe UI,sans-serif;max-width:560px;">
        <h2 style="color:#0f2a44;font-size:18px;margin:0 0 4px;">We couldn't take order ${escapeHtml(orderRef)}</h2>
        <p style="color:#455568;font-size:13px;line-height:1.5;margin:0 0 12px;">
          Hi ${escapeHtml(partner.business_name)}, our warehouse declined this order for ${escapeHtml(lines[0].customer_name)}.
        </p>
        <p style="color:#0f2a44;font-size:13px;margin:0 0 8px;"><strong>Reason:</strong> ${escapeHtml(reason)}</p>
        <ul style="color:#0f2a44;font-size:13px;margin:0 0 12px;padding-left:18px;">${items}</ul>
        <p style="color:#455568;font-size:13px;line-height:1.5;margin:0;">
          The order is cancelled and its stock is back in your available count. Fix what's needed and place it
          again, or reply to this email if you have questions.
        </p>
        <p style="margin:16px 0 0;">
          <a href="${SITE_URL}/dashboard/orders" style="display:inline-block;background:#e8a020;color:#0f2a44;font-weight:600;font-size:13px;padding:10px 16px;border-radius:6px;text-decoration:none;">Go to my orders</a>
        </p>
      </div>
    `,
  });
}
