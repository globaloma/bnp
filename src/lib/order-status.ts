import type { OrderStatus } from "@/types/db";

// Order statuses and who may move an order between them, from the barcode
// pick-and-pack brief. Stock effects of each status live in the database
// (orders_apply_stock trigger, migration 0022); this file is only the rules
// the app enforces and shows.
//
//   Created     storefront checkout started, not paid yet (no stock held)
//   Reserved    paid / created by the merchant: stock allocated
//   Picking     warehouse is picking it (merchant can no longer edit)
//   Packed      packed and labelled
//   Dispatched  handed to the rider: stock leaves on-hand
//   Delivered   customer has it
//   Returned    came back: its units go straight back on hand (0054)
//   Damaged     lost or damaged after leaving
//   Cancelled   cancelled before picking (reservation released)

/** Stock is held for these, and the merchant can still edit or cancel. */
export const MERCHANT_EDITABLE: OrderStatus[] = ["Created", "Reserved"];

/** Allocated to the order but still in the building. */
export const IN_WAREHOUSE: OrderStatus[] = ["Reserved", "Picking", "Packed"];

/** Still in progress, for "open orders" counts. */
export const OPEN_STATUSES: OrderStatus[] = ["Reserved", "Picking", "Packed", "Dispatched"];

export function merchantCanEdit(status: OrderStatus): boolean {
  return MERCHANT_EDITABLE.includes(status);
}

/**
 * Statuses a merchant may set from the current one. The warehouse handles
 * Picking -> Packed -> Dispatched; merchants cancel before picking starts,
 * and report how it went after it leaves (their own riders included).
 */
export function merchantStatusOptions(current: OrderStatus): OrderStatus[] {
  switch (current) {
    case "Created":
    case "Reserved":
      return [current, "Cancelled"];
    case "Dispatched":
      return ["Dispatched", "Delivered", "Damaged"];
    case "Delivered":
      return ["Delivered", "Damaged"];
    default:
      return [current];
  }
}

/**
 * Statuses the warehouse may set from the Orders page. Moving an order to
 * Picking, Packed or Dispatched there runs the same database steps as the
 * Picking and Dispatch screens (one-tap pick from bins, migration 0049, then
 * dispatch), so bin counts stay right; staff can also cancel before dispatch
 * and record what happened afterwards. Created (unpaid storefront) orders
 * can only be cancelled.
 */
export function fcStatusOptions(current: OrderStatus): OrderStatus[] {
  switch (current) {
    case "Created":
      return ["Created", "Cancelled"];
    case "Reserved":
      return ["Reserved", "Picking", "Packed", "Dispatched", "Cancelled"];
    case "Picking":
      return ["Picking", "Packed", "Dispatched", "Cancelled"];
    case "Packed":
      return ["Packed", "Dispatched", "Cancelled"];
    case "Dispatched":
      return ["Dispatched", "Delivered", "Returned", "Damaged"];
    case "Delivered":
      return ["Delivered", "Returned", "Damaged"];
    // Marked Returned by mistake, or delivered after all: its stock leaves again (0054).
    case "Returned":
      return ["Returned", "Delivered"];
    default:
      return [current];
  }
}

/** Badge colours, shared by every order list. */
export const STATUS_BADGE: Record<OrderStatus, string> = {
  Created: "bg-stone text-graphite",
  Reserved: "bg-gold/20 text-navy",
  Picking: "bg-gold text-navy",
  Packed: "bg-sky text-white",
  Dispatched: "bg-teal text-white",
  Delivered: "bg-navy text-white",
  Returned: "bg-coral text-white",
  Damaged: "bg-destructive text-white",
  Cancelled: "bg-stone text-mist line-through",
};

/** Left accent on order cards. */
export const STATUS_ACCENT: Record<OrderStatus, "gold" | "teal" | "none" | "destructive"> = {
  Created: "none",
  Reserved: "gold",
  Picking: "gold",
  Packed: "teal",
  Dispatched: "teal",
  Delivered: "none",
  Returned: "destructive",
  Damaged: "destructive",
  Cancelled: "none",
};

/** How an order's payment reads to people: "pending" is shown as Unpaid. */
export function paymentLabel(status: "paid" | "pending" | "failed"): string {
  return status === "paid" ? "Paid" : status === "failed" ? "Payment failed" : "Unpaid";
}
