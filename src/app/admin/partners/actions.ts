"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendWelcomeEmail } from "@/lib/welcome-email";
import type { PartnerStatus } from "@/types/db";

type ActionResult = { ok: true } | { ok: false; error: string };

export async function setPartnerStatus(
  partnerId: string,
  status: PartnerStatus,
  reason?: string,
): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_partner_status", {
    p_partner_id: partnerId,
    p_status: status,
    p_reason: reason || null,
  });

  if (error) return { ok: false, error: error.message };

  // First approval only; sendWelcomeEmail skips anyone already welcomed.
  if (status === "active") after(() => sendWelcomeEmail(partnerId));

  revalidatePath("/admin/partners");
  return { ok: true };
}

/** Lets a warehouse account approve stock adjustments (counts, quarantine). */
export async function setSupervisor(partnerId: string, on: boolean): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_supervisor", { p_partner: partnerId, p_on: on });
  if (error) return { ok: false, error: error.message.replace(/^.*?ERROR:\s*/, "") };
  revalidatePath("/admin/partners");
  return { ok: true };
}

/**
 * Admins only: permanently delete an invalid merchant account (a fake or
 * duplicate signup). Only allowed when the merchant has no orders, no stock
 * on the shelves, no invoices and an empty wallet, so real trading history
 * is never wiped; suspend those instead. The admin confirms by typing the
 * business name. Deleting the login removes the account and its empty
 * records (products, settings) with it.
 */
export async function deleteMerchantAccount(partnerId: string, confirmName: string): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sign in again." };
  const { data: me } = await supabase.from("partners").select("is_admin").eq("id", user.id).maybeSingle();
  if (!me?.is_admin) return { ok: false, error: "Only an admin can delete accounts." };
  if (partnerId === user.id) return { ok: false, error: "You can't delete your own account." };

  const admin = createAdminClient();
  const { data: partner } = await admin
    .from("partners")
    .select("id, business_name, role, is_admin, wallet_balance")
    .eq("id", partnerId)
    .maybeSingle();
  if (!partner) return { ok: false, error: "Account not found." };
  if (partner.role !== "merchant" || partner.is_admin) {
    return { ok: false, error: "Only merchant accounts can be deleted here." };
  }
  if (confirmName.trim().toLowerCase() !== partner.business_name.trim().toLowerCase()) {
    return { ok: false, error: "Type the business name exactly to confirm." };
  }

  const [orders, stock, invoices] = await Promise.all([
    admin.from("orders").select("id", { count: "exact", head: true }).eq("partner_id", partnerId),
    admin.from("products").select("on_hand").eq("partner_id", partnerId).gt("on_hand", 0),
    admin.from("invoices").select("id", { count: "exact", head: true }).eq("partner_id", partnerId),
  ]);
  const reasons: string[] = [];
  if ((orders.count ?? 0) > 0) reasons.push(`${orders.count} order line(s)`);
  if ((stock.data ?? []).length > 0) reasons.push("stock in the warehouse");
  if ((invoices.count ?? 0) > 0) reasons.push(`${invoices.count} invoice(s)`);
  if (Number(partner.wallet_balance ?? 0) !== 0) reasons.push("money in their wallet");
  if (reasons.length) {
    return {
      ok: false,
      error: `${partner.business_name} has ${reasons.join(", ")}, so it isn't an empty account. Suspend it instead.`,
    };
  }

  const { error } = await admin.auth.admin.deleteUser(partnerId);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/admin/partners");
  return { ok: true };
}
