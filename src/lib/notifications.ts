import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { getResend } from "@/lib/resend";
import { naira } from "@/lib/format";
import { escapeHtml } from "@/lib/spam-guard";
import { isWhatsAppConfigured, sendWhatsApp } from "@/lib/whatsapp";

export const ALERT_FROM =
  process.env.APPLICATION_FROM_EMAIL || "BNP Fulfillment <onboarding@resend.dev>";

export async function getFulfillmentCenterEmails(): Promise<string[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("partners")
    .select("email")
    .eq("role", "fulfillment_center")
    .eq("status", "active");

  return (data ?? []).map((p) => p.email).filter((email): email is string => Boolean(email));
}

/** Emails of every active admin (partners.is_admin), for team notifications. */
export async function getAdminEmails(): Promise<string[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("partners")
    .select("email")
    .eq("is_admin", true)
    .eq("status", "active");

  return (data ?? []).map((p) => p.email).filter((email): email is string => Boolean(email));
}

/** Sends an email through Resend. Resolves to whether it was accepted. */
export async function sendAlertEmail(params: {
  to: string[];
  subject: string;
  html: string;
  from?: string;
  replyTo?: string;
  /** Files to attach, content base64-encoded. */
  attachments?: { filename: string; content: string }[];
}): Promise<boolean> {
  if (params.to.length === 0) return false;

  const resend = getResend();
  if (!resend) return false;

  try {
    const { error } = await resend.emails.send({
      from: params.from ?? ALERT_FROM,
      to: params.to,
      subject: params.subject,
      html: params.html,
      ...(params.replyTo ? { replyTo: params.replyTo } : {}),
      ...(params.attachments?.length ? { attachments: params.attachments } : {}),
    });
    if (error) {
      console.error("[alert-email] Resend error:", error);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[alert-email] Unexpected error:", err);
    return false;
  }
}

/** "Ada's Shop via BNP Fulfillment <contact@...>", using ALERT_FROM's address. */
export function fromAs(businessName: string): string {
  const address = ALERT_FROM.match(/<([^>]+)>/)?.[1] ?? ALERT_FROM;
  const name = businessName.replace(/[<>",]/g, "").trim() || "Your order";
  return `${name} via BNP Fulfillment <${address}>`;
}

export function orderItemRowsHtml(
  lines: { product_name: string; quantity: number; total: number }[],
): string {
  return lines
    .map(
      (r) =>
        `<tr><td style="padding:6px 12px 6px 0;color:#455568;font-size:13px;">${escapeHtml(r.product_name)} × ${r.quantity}</td><td style="padding:6px 0;color:#0f2a44;font-size:13px;font-weight:600;text-align:right;">${naira(r.total)}</td></tr>`,
    )
    .join("");
}

/**
 * Tells every active fulfillment center about a new order, with Accept and
 * Decline buttons. The buttons open the order-review page (signing in first
 * if needed); they never act on their own, because mail scanners open links.
 * Also sends a WhatsApp message to each FC that has a phone number, once a
 * Twilio template is configured (TWILIO_FC_ORDER_TEMPLATE_SID).
 */
export async function alertFulfillmentCenters(params: {
  /** The merchant the order belongs to; adds the Accept / Decline buttons. */
  partnerId?: string;
  merchantName: string;
  orderRef: string;
  customerName: string;
  lines: { product_name: string; quantity: number; total: number }[];
  source: "storefront" | "dashboard" | "marketplace" | "api";
  /** e.g. "Walk-in collection, Tue 4 Nov, 2:00 pm" or "GIG Logistics (Lagos)". */
  delivery?: string;
  /** Delivered to the customer, or collected from the warehouse. */
  fulfilment?: "delivery" | "pickup";
}) {
  const fcs = await getFulfillmentCenterContacts();
  if (fcs.length === 0) return;

  const total = params.lines.reduce((sum, l) => sum + l.total, 0);
  const how =
    params.source === "storefront"
      ? `has a new paid storefront order (${escapeHtml(params.orderRef)})`
      : params.source === "marketplace"
        ? `has a new paid BNP Shop order (${escapeHtml(params.orderRef)})`
        : params.source === "api"
          ? `sent a new order (${escapeHtml(params.orderRef)}) through the API`
          : `created a new order (${escapeHtml(params.orderRef)}) in their dashboard`;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://bnpfulfillment.com";
  const reviewUrl = params.partnerId ? orderReviewUrl(params.partnerId, params.orderRef) : null;
  const kind = params.fulfilment === "pickup" ? "Pickup" : params.fulfilment === "delivery" ? "Delivery" : null;

  const button = (href: string, label: string, bg: string, fg: string) =>
    `<a href="${href}" style="display:inline-block;background:${bg};color:${fg};font-weight:700;font-size:14px;padding:11px 22px;border-radius:6px;text-decoration:none;margin-right:8px;">${label}</a>`;
  const actions = reviewUrl
    ? `<p style="margin:20px 0 0;">
         ${button(`${reviewUrl}?action=accept`, "Accept order", "#2e8b9a", "#ffffff")}
         ${button(`${reviewUrl}?action=decline`, "Decline", "#f1f3f5", "#b42318")}
       </p>
       <p style="color:#8a97a8;font-size:12px;margin:12px 0 0;">You will sign in to the FC dashboard to confirm.</p>`
    : `<p style="font-size:13px;margin:16px 0 0;"><a href="${siteUrl}/fc/orders" style="color:#2e8b9a;">Open your orders</a></p>`;

  await sendAlertEmail({
    to: fcs.map((f) => f.email),
    subject: `New order to accept: ${params.orderRef} - ${naira(total)}${kind ? ` (${kind})` : ""}`,
    html: `
      <div style="font-family:system-ui,Segoe UI,sans-serif;max-width:560px;">
        <h2 style="color:#0f2a44;font-size:18px;margin:0 0 4px;">New order: accept or decline</h2>
        <p style="color:#455568;font-size:13px;margin:0 0 16px;">${escapeHtml(params.merchantName)} ${how} for ${escapeHtml(params.customerName)}.</p>
        ${kind ? `<p style="color:#0f2a44;font-size:13px;margin:0 0 6px;"><strong>Type:</strong> ${kind}</p>` : ""}
        ${params.delivery ? `<p style="color:#0f2a44;font-size:13px;margin:0 0 12px;"><strong>${kind === "Pickup" ? "Collection" : "Delivery"}:</strong> ${escapeHtml(params.delivery)}</p>` : ""}
        <table style="border-collapse:collapse;width:100%;">${orderItemRowsHtml(params.lines)}</table>
        <p style="color:#0f2a44;font-size:14px;font-weight:700;margin:12px 0 0;">Total: ${naira(total)}</p>
        ${actions}
      </div>
    `,
  });

  // WhatsApp needs an approved Twilio template for messages we start.
  // Template variables: {{1}} merchant, {{2}} order ref, {{3}} items, {{4}} link.
  const templateSid = process.env.TWILIO_FC_ORDER_TEMPLATE_SID;
  if (templateSid && isWhatsAppConfigured()) {
    const items = params.lines
      .map((l) => `${l.quantity} x ${l.product_name}`)
      .join(", ")
      .slice(0, 300);
    await Promise.all(
      fcs
        .filter((f) => f.phone)
        .map(async (f) => {
          const sent = await sendWhatsApp({
            to: f.phone as string,
            contentSid: templateSid,
            contentVariables: {
              "1": params.merchantName,
              "2": params.orderRef,
              "3": items,
              "4": reviewUrl ?? `${siteUrl}/fc/orders`,
            },
          });
          if (!sent.ok) console.error("[notifications] FC WhatsApp failed:", sent.error);
        }),
    );
  }
}

/** Where an Accept / Decline link lands: the order-review page for one order. */
export function orderReviewUrl(partnerId: string, orderRef: string): string {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://bnpfulfillment.com";
  return `${siteUrl}/order-review/${partnerId}/${encodeURIComponent(orderRef)}`;
}

/** Email and phone of every active fulfillment center. */
async function getFulfillmentCenterContacts(): Promise<{ email: string; phone: string | null }[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("partners")
    .select("email, phone")
    .eq("role", "fulfillment_center")
    .eq("status", "active");
  return (data ?? [])
    .filter((p) => Boolean(p.email))
    .map((p) => ({ email: p.email as string, phone: (p.phone as string | null) ?? null }));
}
