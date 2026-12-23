"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { friendlyError } from "@/lib/deliveries";
import { emailOrderDeclined } from "@/lib/order-declined-email";
import { requestDeliveryConfirmation } from "@/lib/delivery-feedback";
import { isPickupMethod } from "@/lib/order-journey";
import type { ScanResult } from "@/types/db";
import { dispatchOrder, pickFromBins } from "../picking/actions";

// The order journey from the warehouse side (migration 0051). Each step acts
// on the whole order and goes through a database function that checks the
// caller is warehouse staff.
//
//   Delivery: accept -> assign rider -> picked up -> in transit -> delivered
//   Pickup:   accept -> picking (one-tap pick) -> collected (delivered)

type Result = { ok: true; message: string } | { ok: false; error: string };

const uuid = z.string().uuid();
const ref = z.string().trim().min(1).max(40);

function valid(partnerId: string, orderRef: string): boolean {
  return uuid.safeParse(partnerId).success && ref.safeParse(orderRef).success;
}

function refresh() {
  revalidatePath("/fc/orders");
  revalidatePath("/fc/picking");
  revalidatePath("/fc/dispatch");
  revalidatePath("/fc");
  revalidatePath("/dashboard/orders");
}

function fromScan(r: ScanResult): Result {
  return r.ok ? { ok: true, message: r.message } : { ok: false, error: r.message };
}

async function rpc(fn: string, args: Record<string, unknown>): Promise<Result> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: friendlyError(error.message) };
  return fromScan(data as ScanResult);
}

/** The order's delivery method and where its slowest line is. */
async function orderState(partnerId: string, orderRef: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("orders")
    .select("status, delivery_method, rider_name, accepted_at")
    .eq("partner_id", partnerId)
    .eq("order_ref", orderRef)
    .neq("status", "Cancelled");
  if (!data?.length) return null;
  const statuses = data.map((l) => l.status as string);
  return {
    method: (data[0].delivery_method as string | null) ?? null,
    hasRider: data.some((l) => l.rider_name),
    accepted: data.some((l) => l.accepted_at),
    needsPicking: statuses.some((s) => s === "Reserved" || s === "Picking"),
    packed: statuses.every((s) => s === "Packed"),
    dispatched: statuses.every((s) => s === "Dispatched"),
    returned: statuses.every((s) => s === "Returned"),
  };
}

export async function acceptOrder(partnerId: string, orderRef: string): Promise<Result> {
  if (!valid(partnerId, orderRef)) return { ok: false, error: "Order not found." };
  const result = await rpc("accept_order", { p_partner: partnerId, p_order_ref: orderRef });
  if (result.ok) refresh();
  return result;
}

/** Declines (cancels) the order, which puts its stock back, and emails the merchant the reason. */
export async function declineOrder(partnerId: string, orderRef: string, reason: string): Promise<Result> {
  if (!valid(partnerId, orderRef)) return { ok: false, error: "Order not found." };
  const result = await rpc("decline_order", {
    p_partner: partnerId,
    p_order_ref: orderRef,
    p_reason: reason.slice(0, 300),
  });
  if (result.ok) {
    after(() => emailOrderDeclined(partnerId, orderRef));
    refresh();
  }
  return result;
}

export async function assignRider(partnerId: string, orderRef: string, name: string, phone: string): Promise<Result> {
  if (!valid(partnerId, orderRef)) return { ok: false, error: "Order not found." };
  const result = await rpc("assign_rider", {
    p_partner: partnerId,
    p_order_ref: orderRef,
    p_name: name.slice(0, 80),
    p_phone: phone.slice(0, 30),
  });
  if (result.ok) refresh();
  return result;
}

/** Pickup: pick the whole order from its bins; it's then ready for collection. */
export async function pickForCollection(partnerId: string, orderRef: string): Promise<Result> {
  if (!valid(partnerId, orderRef)) return { ok: false, error: "Order not found." };
  const result = fromScan(await pickFromBins(partnerId, orderRef));
  if (result.ok) refresh();
  return result;
}

/**
 * Delivery: the rider has collected the parcel. Picks anything still to pick
 * from its bins, then dispatches it (stock leaves the warehouse).
 */
export async function markPickedUp(partnerId: string, orderRef: string): Promise<Result> {
  if (!valid(partnerId, orderRef)) return { ok: false, error: "Order not found." };
  const state = await orderState(partnerId, orderRef);
  if (!state) return { ok: false, error: "Order not found." };
  if (!state.accepted) return { ok: false, error: "Accept the order first." };
  if (state.method === "bnp_dispatch" && !state.hasRider) return { ok: false, error: "Assign a rider first." };
  if (state.needsPicking) {
    const picked = await pickFromBins(partnerId, orderRef);
    if (!picked.ok) return { ok: false, error: picked.message };
  }
  const sent = fromScan(await dispatchOrder(partnerId, orderRef));
  refresh();
  return sent.ok ? { ok: true, message: "Picked up. The parcel is with the rider." } : sent;
}

export async function markInTransit(partnerId: string, orderRef: string): Promise<Result> {
  if (!valid(partnerId, orderRef)) return { ok: false, error: "Order not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_delivery_progress", {
    p_partner: partnerId,
    p_order_ref: orderRef,
    p_progress: "in_transit",
    p_note: null,
  });
  if (error) return { ok: false, error: friendlyError(error.message) };
  refresh();
  return { ok: true, message: "Marked in transit." };
}

/**
 * Delivered. For a pickup this is the collection: anything not yet picked is
 * picked from its bins and the order is handed over (dispatched) first.
 */
export async function markDelivered(partnerId: string, orderRef: string): Promise<Result> {
  if (!valid(partnerId, orderRef)) return { ok: false, error: "Order not found." };
  const state = await orderState(partnerId, orderRef);
  if (!state) return { ok: false, error: "Order not found." };
  if (!state.accepted) return { ok: false, error: "Accept the order first." };

  if (!state.dispatched && !state.returned) {
    if (!isPickupMethod(state.method)) {
      return { ok: false, error: "Mark it picked up by the rider first." };
    }
    if (state.needsPicking) {
      const picked = await pickFromBins(partnerId, orderRef);
      if (!picked.ok) return { ok: false, error: picked.message };
    }
    const handed = await dispatchOrder(partnerId, orderRef);
    if (!handed.ok) return { ok: false, error: handed.message };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("orders")
    .update({ status: "Delivered" })
    .eq("partner_id", partnerId)
    .eq("order_ref", orderRef)
    .in("status", ["Dispatched", "Returned"]);
  if (error) return { ok: false, error: friendlyError(error.message) };
  // A returned order marked Delivered: its stock leaves again (0054).
  if (!state.returned) after(() => requestDeliveryConfirmation(partnerId, orderRef));
  refresh();
  return { ok: true, message: isPickupMethod(state.method) ? "Collected. Order delivered." : "Delivered." };
}

/**
 * Admins only: mark the whole order paid once BNP has confirmed the money
 * arrived (or back to unpaid if it was marked by mistake). The order invoice
 * then shows Paid. Merchants can't do this (migration 0053).
 */
export async function setOrderPaid(partnerId: string, orderRef: string, paid: boolean): Promise<Result> {
  if (!valid(partnerId, orderRef)) return { ok: false, error: "Order not found." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sign in again." };
  const { data: me } = await supabase.from("partners").select("is_admin").eq("id", user.id).maybeSingle();
  if (!me?.is_admin) return { ok: false, error: "Only an admin can change whether an order is paid." };

  // The service client: admins who aren't warehouse staff have no update
  // policy on orders. The admin check above is what authorises this.
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("orders")
    .update(
      paid
        ? { payment_status: "paid", paid_at: new Date().toISOString(), paid_marked_by: user.id }
        : { payment_status: "pending", paid_at: null, paid_marked_by: null },
    )
    .eq("partner_id", partnerId)
    .eq("order_ref", orderRef)
    .neq("channel", "storefront")
    .neq("channel", "marketplace")
    .select("id");
  if (error) return { ok: false, error: friendlyError(error.message) };
  if (!data?.length) {
    return { ok: false, error: "Online-shop orders are marked paid by the card payment, not by hand." };
  }
  refresh();
  return { ok: true, message: paid ? `${orderRef} marked paid.` : `${orderRef} marked unpaid.` };
}

/**
 * A returned order goes out to the customer again. The units that came back
 * leave stock again, and it continues from Picked up (0054).
 */
export async function resendOrder(partnerId: string, orderRef: string): Promise<Result> {
  if (!valid(partnerId, orderRef)) return { ok: false, error: "Order not found." };
  const result = await rpc("resend_returned_order", { p_partner: partnerId, p_order_ref: orderRef });
  if (result.ok) refresh();
  return result;
}

// Orders still in the building (or cancelled) can be deleted by warehouse
// staff; the database releases any stock they held. Once an order has left
// the warehouse it's a delivery and billing record, so only an admin can
// delete it (stock that left is not put back).
const FC_DELETABLE = ["Created", "Reserved", "Picking", "Packed", "Cancelled"];

export async function deleteOrderAsFc(partnerId: string, orderRef: string): Promise<Result> {
  if (!valid(partnerId, orderRef)) return { ok: false, error: "Order not found." };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Sign in again." };
  const { data: me } = await supabase.from("partners").select("role, is_admin").eq("id", user.id).maybeSingle();
  const isAdmin = Boolean(me?.is_admin);
  if (!isAdmin && me?.role !== "fulfillment_center") {
    return { ok: false, error: "Only warehouse staff can delete orders here." };
  }

  // The service client: warehouse staff have no delete policy on orders.
  // The role check above is what authorises this.
  const admin = createAdminClient();
  const { data: lines } = await admin
    .from("orders")
    .select("status")
    .eq("partner_id", partnerId)
    .eq("order_ref", orderRef);
  if (!lines?.length) return { ok: false, error: "Order not found." };
  if (!isAdmin && lines.some((l) => !FC_DELETABLE.includes(l.status))) {
    return { ok: false, error: "This order has left the warehouse, so only an admin can delete it." };
  }

  const { error } = await admin.from("orders").delete().eq("partner_id", partnerId).eq("order_ref", orderRef);
  if (error) return { ok: false, error: friendlyError(error.message) };
  refresh();
  return { ok: true, message: `${orderRef} deleted.` };
}
