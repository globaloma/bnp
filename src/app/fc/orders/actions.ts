"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requestDeliveryConfirmation } from "@/lib/delivery-feedback";
import { emailDeliveryFailed } from "@/lib/delivery-failure-email";
import type { DeliveryProgress } from "@/lib/delivery-progress";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/schemas/order";
import type { OrderStatus } from "@/types/db";
import { ORDER_STATUSES } from "@/types/db";
import { fcStatusOptions } from "@/lib/order-status";
import { dispatchOrder, pickFromBins, startPicking } from "../picking/actions";

export async function updateOrderStatusAsFc(
  orderId: string,
  status: OrderStatus,
): Promise<ActionResult> {
  if (!ORDER_STATUSES.includes(status)) return { ok: false, error: "Invalid status" };
  const supabase = await createClient();
  const { data: current } = await supabase
    .from("orders")
    .select("status, partner_id, order_ref")
    .eq("id", orderId)
    .maybeSingle();
  if (!current) return { ok: false, error: "Order not found." };
  if (current.status === status) return { ok: true };
  if (!fcStatusOptions(current.status as OrderStatus).includes(status)) {
    return { ok: false, error: `A ${current.status} order can't be set to ${status}.` };
  }

  // Moving an order forward through the warehouse acts on the whole order and
  // runs the real steps (pick from bins, then dispatch), so bin counts and
  // on-hand stay right. A bare status change would skip them.
  if (status === "Picking" || status === "Packed" || status === "Dispatched") {
    const partnerId = current.partner_id as string;
    const ref = current.order_ref as string;
    if (status === "Picking") {
      const r = await startPicking(partnerId, ref);
      return r.ok ? { ok: true } : { ok: false, error: r.message };
    }
    if (current.status === "Reserved" || current.status === "Picking") {
      const picked = await pickFromBins(partnerId, ref);
      if (!picked.ok) return { ok: false, error: picked.message };
    }
    if (status === "Dispatched") {
      const sent = await dispatchOrder(partnerId, ref);
      if (!sent.ok) return { ok: false, error: sent.message };
    }
    return { ok: true };
  }
  const { data: updated, error } = await supabase
    .from("orders")
    .update({ status })
    .eq("id", orderId)
    .select("partner_id, order_ref")
    .maybeSingle();

  if (error) return { ok: false, error: error.message };

  if (status === "Delivered" && updated) {
    after(() => requestDeliveryConfirmation(updated.partner_id, updated.order_ref));
  }

  revalidatePath("/fc/orders");
  revalidatePath("/fc/picking");
  revalidatePath("/fc/putaway");
  revalidatePath("/fc");
  return { ok: true };
}

/** On the way, or a failed delivery attempt (with the reason). Emails the merchant on a failure. */
export async function setDeliveryProgressAsFc(
  partnerId: string,
  orderRef: string,
  progress: DeliveryProgress,
  note?: string,
): Promise<ActionResult> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_delivery_progress", {
    p_partner: partnerId,
    p_order_ref: orderRef,
    p_progress: progress,
    p_note: note ?? null,
  });
  if (error) return { ok: false, error: error.message };
  if (progress === "failed") after(() => emailDeliveryFailed(partnerId, orderRef));
  revalidatePath("/fc/orders");
  return { ok: true };
}

/**
 * Records who covers this order's delivery fee: 'merchant' = BNP fronted it and
 * bills the merchant (shows on their invoice / Enterprise wallet), 'customer' =
 * the customer paid, 'none' = the merchant handled it themselves. FC/admin are
 * exempt from orders_delivery_freeze (migration 0029), so this update applies.
 */
export async function setDeliveryBillingAsFc(
  orderId: string,
  billedTo: "merchant" | "customer" | "none",
): Promise<ActionResult> {
  if (!["merchant", "customer", "none"].includes(billedTo)) return { ok: false, error: "Invalid option." };
  const supabase = await createClient();
  const { data: order } = await supabase
    .from("orders")
    .select("partner_id, order_ref, status")
    .eq("id", orderId)
    .maybeSingle();
  if (!order) return { ok: false, error: "Order not found." };
  if (order.status === "Delivered" || order.status === "Cancelled") {
    return { ok: false, error: `Delivery billing is locked once an order is ${order.status}.` };
  }
  const { error } = await supabase
    .from("orders")
    .update({ delivery_billed_to: billedTo })
    .eq("partner_id", order.partner_id)
    .eq("order_ref", order.order_ref);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/fc/orders");
  return { ok: true };
}
