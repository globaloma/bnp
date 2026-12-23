import type { Order } from "@/types/db";

// The order journey merchants and the warehouse follow (migration 0051),
// worked out from the warehouse status plus the accept / rider fields:
//
//   Delivery: Order placed -> Accepted -> Rider assigned -> Picked up
//             -> In transit -> Delivered
//   Pickup:   Order placed -> Accepted -> Picking -> Delivered (collected)
//
// Pickup = walk-in collection or the merchant's own rider collecting.
// Picking and packing still happen in the warehouse; on a delivery order they
// sit inside "Accepted" / "Rider assigned" and merchants don't see them.
// For an external carrier (GIG, UPS, ...) the carrier is the rider, so
// "Rider assigned" is done as soon as the order is accepted.

export type Fulfilment = "delivery" | "pickup";

export type JourneyStepKey =
  | "placed"
  | "accepted"
  | "rider_assigned"
  | "picking"
  | "picked_up"
  | "in_transit"
  | "delivered";

export type JourneyStep = { key: JourneyStepKey; label: string };

const DELIVERY_STEPS: JourneyStep[] = [
  { key: "placed", label: "Order placed" },
  { key: "accepted", label: "Accepted" },
  { key: "rider_assigned", label: "Rider assigned" },
  { key: "picked_up", label: "Picked up" },
  { key: "in_transit", label: "In transit" },
  { key: "delivered", label: "Delivered" },
];

const PICKUP_STEPS: JourneyStep[] = [
  { key: "placed", label: "Order placed" },
  { key: "accepted", label: "Accepted" },
  { key: "picking", label: "Picking" },
  { key: "delivered", label: "Delivered" },
];

/** Methods that are collected from the warehouse rather than delivered by BNP. */
export function isPickupMethod(method: string | null | undefined): boolean {
  return method === "walk_in" || method === "own_rider";
}

export function fulfilmentOf(method: string | null | undefined): Fulfilment {
  return isPickupMethod(method) ? "pickup" : "delivery";
}

/** An external carrier rather than BNP's own riders. */
function isCarrier(method: string | null | undefined): boolean {
  return !!method && method !== "bnp_dispatch" && !isPickupMethod(method);
}

export type JourneyLine = Pick<
  Order,
  | "status"
  | "delivery_method"
  | "delivery_progress"
  | "accepted_at"
  | "declined_at"
  | "declined_reason"
  | "rider_name"
  | "rider_phone"
>;

/** Where an order stands: its steps, the current one, and anything off the happy path. */
export type Journey = {
  fulfilment: Fulfilment;
  steps: JourneyStep[];
  /** Index of the step reached; -1 when declined or cancelled before anything happened. */
  reached: number;
  /** The one-word state to show in a badge. */
  label: string;
  tone: "waiting" | "active" | "done" | "problem" | "stopped";
  /** Set when the order left the happy path. */
  exception: "declined" | "cancelled" | "failed" | "returned" | "damaged" | null;
  /** Pickup only: picked and packed, waiting for collection. */
  readyForCollection: boolean;
  declinedReason: string | null;
  rider: { name: string; phone: string | null } | null;
};

const PROGRESS = ["Created", "Reserved", "Picking", "Packed", "Dispatched", "Delivered", "Returned", "Damaged"];

/** The journey of one order, from all its lines. */
export function orderJourney(lines: JourneyLine[]): Journey {
  const first = lines[0];
  const fulfilment = fulfilmentOf(first.delivery_method);
  const steps = fulfilment === "pickup" ? PICKUP_STEPS : DELIVERY_STEPS;
  const idx = (key: JourneyStepKey) => steps.findIndex((s) => s.key === key);
  const live = lines.filter((l) => l.status !== "Cancelled");
  const accepted = lines.some((l) => l.accepted_at);
  const riderLine = lines.find((l) => l.rider_name);
  const rider = riderLine ? { name: riderLine.rider_name as string, phone: riderLine.rider_phone } : null;
  const declinedLine = lines.find((l) => l.declined_at);

  const base = {
    fulfilment,
    steps,
    readyForCollection: false,
    declinedReason: declinedLine?.declined_reason ?? null,
    rider,
  };

  if (live.length === 0) {
    if (declinedLine) {
      return { ...base, reached: -1, label: "Declined", tone: "stopped", exception: "declined" };
    }
    return { ...base, reached: accepted ? idx("accepted") : -1, label: "Cancelled", tone: "stopped", exception: "cancelled" };
  }

  // The order is only as far along as its slowest line.
  const slowest = live.reduce((a, b) => (PROGRESS.indexOf(b.status) < PROGRESS.indexOf(a.status) ? b : a));
  const s = slowest.status;

  if (s === "Returned" || s === "Damaged") {
    return {
      ...base,
      reached: idx("delivered") - (fulfilment === "delivery" ? 1 : 0),
      label: s,
      tone: "problem",
      exception: s === "Returned" ? "returned" : "damaged",
    };
  }
  if (s === "Delivered") {
    return { ...base, reached: idx("delivered"), label: "Delivered", tone: "done", exception: null };
  }

  if (fulfilment === "pickup") {
    if (s === "Dispatched") {
      // Handed over at the counter but not yet marked delivered.
      return { ...base, reached: idx("picking"), label: "Collected", tone: "active", exception: null, readyForCollection: true };
    }
    if (s === "Picking" || s === "Packed") {
      return {
        ...base,
        reached: idx("picking"),
        label: s === "Packed" ? "Ready for collection" : "Picking",
        tone: "active",
        exception: null,
        readyForCollection: s === "Packed",
      };
    }
    return accepted
      ? { ...base, reached: idx("accepted"), label: "Accepted", tone: "active", exception: null }
      : { ...base, reached: idx("placed"), label: "Order placed", tone: "waiting", exception: null };
  }

  // Delivery
  if (s === "Dispatched") {
    if (slowest.delivery_progress === "failed") {
      return { ...base, reached: idx("in_transit"), label: "Delivery failed", tone: "problem", exception: "failed" };
    }
    if (slowest.delivery_progress === "in_transit") {
      return { ...base, reached: idx("in_transit"), label: "In transit", tone: "active", exception: null };
    }
    return { ...base, reached: idx("picked_up"), label: "Picked up", tone: "active", exception: null };
  }
  if (!accepted) {
    return { ...base, reached: idx("placed"), label: "Order placed", tone: "waiting", exception: null };
  }
  if (rider || isCarrier(first.delivery_method)) {
    return { ...base, reached: idx("rider_assigned"), label: "Rider assigned", tone: "active", exception: null };
  }
  return { ...base, reached: idx("accepted"), label: "Accepted", tone: "active", exception: null };
}

/** Badge colours for a journey state. */
export const JOURNEY_TONE: Record<Journey["tone"], string> = {
  waiting: "bg-gold/20 text-navy",
  active: "bg-teal text-white",
  done: "bg-navy text-white",
  problem: "bg-destructive text-white",
  stopped: "bg-stone text-mist",
};

/** Filters on the order lists, in journey order. */
export const JOURNEY_FILTERS = [
  "Order placed",
  "Accepted",
  "Rider assigned",
  "Picking",
  "Ready for collection",
  "Picked up",
  "In transit",
  "Delivered",
  "Delivery failed",
  "Returned",
  "Damaged",
  "Declined",
  "Cancelled",
] as const;
