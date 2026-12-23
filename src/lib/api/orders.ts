import "server-only";
import { after } from "next/server";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApiAuth } from "@/lib/api/auth";
import { priceDelivery } from "@/lib/delivery-pricing";
import { computeMultiLineTotals, generateOrderRef } from "@/lib/orders";
import { unitPrice } from "@/lib/product-price";
import { alertFulfillmentCenters } from "@/lib/notifications";
import { fulfilmentOf } from "@/lib/order-journey";
import { sendQueuedLowStockAlerts } from "@/lib/low-stock-email";
import { createAdminClient } from "@/lib/supabase/admin";
import type { OrderStatus, WarehouseLocation } from "@/types/db";

// Orders through the public API (v1). Shared by POST/GET /api/v1/orders and
// GET /api/v1/orders/{orderRef}.
//
// Live orders become ordinary order lines (channel 'api') with the same rules
// as a merchant's dashboard order (src/lib/create-dashboard-order.ts): BNP
// catalogue prices, BNP delivery pricing billed to the merchant, status
// Reserved so the database allocates the stock, and the warehouse is alerted.
// Test orders run every check and price the order, but write no order lines,
// hold no stock and bill nothing; they're kept in api_orders.sandbox.

// ---------------------------------------------------------------------------
// The order shape every endpoint returns
// ---------------------------------------------------------------------------

/** Public statuses. Integrators see these, never our internal enum. */
export type ApiOrderStatus =
  | "received"
  | "picking"
  | "packed"
  | "dispatched"
  | "delivery_failed"
  | "delivered"
  | "returned"
  | "damaged"
  | "cancelled";

export type ApiOrder = {
  orderRef: string;
  reference: string | null;
  environment: "test" | "live";
  status: ApiOrderStatus;
  createdAt: string;
  customer: { name: string; phone: string | null; email: string | null; address: string | null };
  items: {
    sku: string | null;
    name: string;
    quantity: number;
    unitPrice: number;
    vat: number;
    total: number;
    status: ApiOrderStatus;
  }[];
  delivery: {
    method: string | null;
    zone: string | null;
    fee: number;
    hub: WarehouseLocation;
    trackingNumber: string | null;
    pickupAt: string | null;
    dispatchedAt: string | null;
    deliveredAt: string | null;
  };
  notes: string | null;
  totals: { subtotal: number; vat: number; delivery: number; total: number; currency: "NGN" };
};

/**
 * A stored sandbox order in the documented field order. jsonb keeps keys
 * sorted by length, not as written, so rebuild the shape on the way out.
 */
export function fromSandbox(o: ApiOrder): ApiOrder {
  return {
    orderRef: o.orderRef,
    reference: o.reference,
    environment: o.environment,
    status: o.status,
    createdAt: o.createdAt,
    customer: {
      name: o.customer.name,
      phone: o.customer.phone,
      email: o.customer.email,
      address: o.customer.address,
    },
    items: o.items.map((i) => ({
      sku: i.sku,
      name: i.name,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      vat: i.vat,
      total: i.total,
      status: i.status,
    })),
    delivery: {
      method: o.delivery.method,
      zone: o.delivery.zone,
      fee: o.delivery.fee,
      hub: o.delivery.hub,
      trackingNumber: o.delivery.trackingNumber,
      pickupAt: o.delivery.pickupAt,
      dispatchedAt: o.delivery.dispatchedAt,
      deliveredAt: o.delivery.deliveredAt,
    },
    notes: o.notes,
    totals: {
      subtotal: o.totals.subtotal,
      vat: o.totals.vat,
      delivery: o.totals.delivery,
      total: o.totals.total,
      currency: o.totals.currency,
    },
  };
}

/** List cursors are opaque to integrators: a URL-safe encoding of created_at. */
export function encodeCursor(createdAt: string): string {
  return Buffer.from(createdAt, "utf8").toString("base64url");
}

export function decodeCursor(cursor: string): string | null {
  const value = Buffer.from(cursor, "base64url").toString("utf8");
  return Number.isNaN(Date.parse(value)) ? null : value;
}

/** Furthest-behind first: an order is only as far along as its slowest line. */
const PROGRESS: OrderStatus[] = [
  "Created",
  "Reserved",
  "Picking",
  "Packed",
  "Dispatched",
  "Delivered",
  "Returned",
  "Damaged",
];

function publicStatus(status: OrderStatus, progress: string | null): ApiOrderStatus {
  switch (status) {
    case "Created":
    case "Reserved":
      return "received";
    case "Picking":
      return "picking";
    case "Packed":
      return "packed";
    case "Dispatched":
      return progress === "failed" ? "delivery_failed" : "dispatched";
    case "Delivered":
      return "delivered";
    case "Returned":
      return "returned";
    case "Damaged":
      return "damaged";
    case "Cancelled":
      return "cancelled";
  }
}

/** Columns read for a live order; `products(sku)` follows orders.product_id. */
export const ORDER_LINE_COLUMNS =
  "order_ref, status, delivery_progress, placed_at, customer_name, customer_phone, customer_email, " +
  "delivery_address, notes, product_name, quantity, unit_price, subtotal, discount_amount, vat_amount, " +
  "delivery_fee, total, location, delivery_method, delivery_zone, tracking_number, pickup_at, " +
  "dispatched_at, delivered_at, products(sku)";

export type OrderLineRow = {
  order_ref: string;
  status: OrderStatus;
  delivery_progress: string | null;
  placed_at: string;
  customer_name: string;
  customer_phone: string | null;
  customer_email: string | null;
  delivery_address: string | null;
  notes: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
  discount_amount: number;
  vat_amount: number;
  delivery_fee: number;
  total: number;
  location: WarehouseLocation;
  delivery_method: string | null;
  delivery_zone: string | null;
  tracking_number: string | null;
  pickup_at: string | null;
  dispatched_at: string | null;
  delivered_at: string | null;
  products: { sku: string | null } | null;
};

const money = (n: number) => Math.round(Number(n) * 100) / 100;

/** One live order (all its lines) in the public shape. */
export function toApiOrder(lines: OrderLineRow[], reference: string | null): ApiOrder {
  const first = lines[0];
  const open = lines.filter((l) => l.status !== "Cancelled");
  const slowest = open.length
    ? open.reduce((a, b) => (PROGRESS.indexOf(b.status) < PROGRESS.indexOf(a.status) ? b : a))
    : first;
  const sum = (pick: (l: OrderLineRow) => number) => money(lines.reduce((acc, l) => acc + Number(pick(l)), 0));

  return {
    orderRef: first.order_ref,
    reference,
    environment: "live",
    status: publicStatus(slowest.status, slowest.delivery_progress),
    createdAt: first.placed_at,
    customer: {
      name: first.customer_name,
      phone: first.customer_phone,
      email: first.customer_email,
      address: first.delivery_address,
    },
    items: lines.map((l) => ({
      sku: l.products?.sku ?? null,
      name: l.product_name,
      quantity: l.quantity,
      unitPrice: money(l.unit_price),
      vat: money(l.vat_amount),
      total: money(Number(l.subtotal) - Number(l.discount_amount) + Number(l.vat_amount)),
      status: publicStatus(l.status, l.delivery_progress),
    })),
    delivery: {
      method: first.delivery_method,
      zone: first.delivery_zone,
      fee: sum((l) => l.delivery_fee),
      hub: first.location,
      trackingNumber: lines.find((l) => l.tracking_number)?.tracking_number ?? null,
      pickupAt: first.pickup_at,
      dispatchedAt: first.dispatched_at,
      deliveredAt: first.delivered_at,
    },
    notes: first.notes,
    totals: {
      subtotal: sum((l) => Number(l.subtotal) - Number(l.discount_amount)),
      vat: sum((l) => l.vat_amount),
      delivery: sum((l) => l.delivery_fee),
      total: sum((l) => l.total),
      currency: "NGN",
    },
  };
}

/** Loads live orders by ref for a merchant, in the public shape, keyed by ref. */
export async function loadLiveOrders(
  admin: SupabaseClient,
  partnerId: string,
  orderRefs: string[],
): Promise<Map<string, ApiOrder>> {
  const out = new Map<string, ApiOrder>();
  if (orderRefs.length === 0) return out;

  const [{ data: rows, error }, { data: refs }] = await Promise.all([
    admin
      .from("orders")
      .select(ORDER_LINE_COLUMNS)
      .eq("partner_id", partnerId)
      .in("order_ref", orderRefs)
      .order("placed_at", { ascending: true }),
    admin
      .from("api_orders")
      .select("order_ref, reference")
      .eq("partner_id", partnerId)
      .eq("environment", "live")
      .in("order_ref", orderRefs),
  ]);
  if (error) throw new Error(error.message);

  const referenceOf = new Map((refs ?? []).map((r) => [r.order_ref as string, r.reference as string]));
  const grouped = new Map<string, OrderLineRow[]>();
  for (const row of (rows ?? []) as unknown as OrderLineRow[]) {
    const list = grouped.get(row.order_ref) ?? [];
    list.push(row);
    grouped.set(row.order_ref, list);
  }
  for (const [ref, lines] of grouped) out.set(ref, toApiOrder(lines, referenceOf.get(ref) ?? null));
  return out;
}

// ---------------------------------------------------------------------------
// Creating an order
// ---------------------------------------------------------------------------

export const createOrderBody = z.object({
  reference: z
    .string()
    .trim()
    .min(1, "`reference` is required: your own order id, used to prevent duplicates.")
    .max(100),
  customer: z.object({
    name: z.string().trim().min(1, "`customer.name` is required.").max(120),
    phone: z.string().trim().max(30).optional(),
    email: z.string().trim().email("`customer.email` is not a valid email.").max(200).optional(),
    address: z.string().trim().max(500).optional(),
  }),
  items: z
    .array(
      z.object({
        sku: z.string().trim().min(1).max(100),
        quantity: z.number().int().min(1).max(10000),
      }),
    )
    .min(1, "`items` needs at least one item.")
    .max(50, "An order can have at most 50 items."),
  delivery: z.object({
    method: z.string().trim().min(1).max(60),
    zone: z.string().trim().min(1).max(120).optional(),
    /** Walk-in only: when the customer collects, ISO 8601 with an offset. */
    pickupAt: z.string().datetime({ offset: true }).optional(),
  }),
  notes: z.string().trim().max(1000).optional(),
});

export type CreateOrderInput = z.infer<typeof createOrderBody>;

export type CreateOrderResult =
  | { ok: true; status: 201; order: ApiOrder }
  | { ok: false; status: number; code: string; message: string };

const fail = (status: number, code: string, message: string): CreateOrderResult => ({
  ok: false,
  status,
  code,
  message,
});

export async function createApiOrder(auth: ApiAuth, d: CreateOrderInput): Promise<CreateOrderResult> {
  const admin = createAdminClient();
  const method = d.delivery.method;

  if (method === "own_rider") {
    return fail(400, "unsupported_method", "`own_rider` orders can't be created through the API.");
  }
  if (method !== "walk_in" && !d.delivery.zone) {
    return fail(400, "zone_required", "`delivery.zone` is required for this delivery method.");
  }
  if (!d.customer.address && method !== "walk_in") {
    return fail(400, "address_required", "`customer.address` is required for delivery.");
  }

  // Same holds as the storefront: an overdue invoice, or an Enterprise wallet
  // below its agreed minimum, stops new orders (exempt accounts never lock).
  const { data: partner } = await admin
    .from("partners")
    .select("business_name, charges_vat, billing_locked, billing_exempt, wallet_locked, plan_type")
    .eq("id", auth.partnerId)
    .single();
  if (!partner) return fail(403, "account_inactive", "This account is not active.");
  if (partner.billing_locked && !partner.billing_exempt) {
    return fail(403, "account_on_hold", "New orders are paused until an overdue invoice is paid.");
  }
  if (partner.wallet_locked && partner.plan_type === "enterprise" && !partner.billing_exempt) {
    return fail(403, "account_on_hold", "New orders are on hold until the wallet is topped up above the agreed minimum.");
  }

  // A reference can only ever be one order per environment.
  const { data: existing } = await admin
    .from("api_orders")
    .select("order_ref")
    .eq("partner_id", auth.partnerId)
    .eq("environment", auth.environment)
    .eq("reference", d.reference)
    .maybeSingle();
  if (existing) return duplicate(d.reference, existing.order_ref as string);

  // The same SKU listed twice becomes one line with the combined quantity.
  const quantities = new Map<string, number>();
  for (const item of d.items) quantities.set(item.sku, (quantities.get(item.sku) ?? 0) + item.quantity);

  const { data: products, error: productError } = await admin
    .from("products")
    .select("id, sku, name, sale_price, promo_price, vat, stock, location, weight_kg")
    .eq("partner_id", auth.partnerId)
    .in("sku", [...quantities.keys()]);
  if (productError) {
    console.error("[api/orders] product lookup failed:", productError.message);
    return fail(503, "orders_unavailable", "Orders are temporarily unavailable.");
  }
  const bySku = new Map((products ?? []).map((p) => [p.sku as string, p]));
  const unknown = [...quantities.keys()].filter((sku) => !bySku.has(sku));
  if (unknown.length) return fail(422, "unknown_sku", `No product with SKU ${unknown.join(", ")} on this account.`);

  const lines = [...quantities].map(([sku, quantity]) => ({ product: bySku.get(sku)!, quantity }));

  const hub = lines[0].product.location as WarehouseLocation;
  if (lines.some((l) => l.product.location !== hub)) {
    return fail(
      422,
      "mixed_locations",
      "All items in one order must be stocked at the same warehouse. Split the order by warehouse.",
    );
  }
  const short = lines.filter((l) => l.product.stock < l.quantity);
  if (short.length) {
    return fail(
      422,
      "insufficient_stock",
      short.map((l) => `${l.product.sku}: ${l.product.stock} available, ${l.quantity} requested`).join("; "),
    );
  }

  let pickupAt: string | null = null;
  if (method === "walk_in") {
    if (!d.delivery.pickupAt) {
      return fail(400, "pickup_time_required", "`delivery.pickupAt` is required for walk-in collection.");
    }
    const when = new Date(d.delivery.pickupAt);
    if (when.getTime() < Date.now()) return fail(400, "pickup_time_past", "`delivery.pickupAt` is in the past.");
    pickupAt = when.toISOString();
  }

  // Weight for weight-priced carriers, from the catalogue.
  const weightKg =
    Math.round(lines.reduce((acc, l) => acc + Number(l.product.weight_kg ?? 0) * l.quantity, 0) * 100) / 100;

  const priced = await priceDelivery(admin, {
    method,
    hub,
    zone: d.delivery.zone,
    weightKg,
    partnerId: auth.partnerId,
    mode: "merchant",
  });
  if (!priced.ok) return fail(422, "not_priceable", priced.error);
  const delivery = priced.delivery;

  const vatRates = lines.map(({ product }) => (partner.charges_vat ? Number(product.vat) : 0));
  const totals = computeMultiLineTotals({
    lines: lines.map(({ product, quantity }, i) => ({ unitPrice: unitPrice(product), quantity, vatRate: vatRates[i] })),
    deliveryFee: delivery.fee,
  });

  let orderRef: string;
  try {
    orderRef =
      auth.environment === "test" ? `TEST-${crypto.randomUUID().slice(0, 8).toUpperCase()}` : await generateOrderRef(admin, auth.partnerId);
  } catch {
    return fail(503, "orders_unavailable", "Could not allocate an order number. Please retry.");
  }

  const now = new Date().toISOString();
  const order: ApiOrder = {
    orderRef,
    reference: d.reference,
    environment: auth.environment,
    status: "received",
    createdAt: now,
    customer: {
      name: d.customer.name,
      phone: d.customer.phone ?? null,
      email: d.customer.email ?? null,
      address: d.customer.address ?? null,
    },
    items: lines.map(({ product, quantity }, i) => {
      const t = totals.perLine[i];
      return {
        sku: product.sku as string,
        name: product.name as string,
        quantity,
        unitPrice: money(unitPrice(product)),
        vat: money(t.vatAmount),
        total: money(t.subtotal - t.discountAmount + t.vatAmount),
        status: "received" as const,
      };
    }),
    delivery: {
      method,
      zone: delivery.zone,
      fee: money(delivery.fee),
      hub,
      trackingNumber: null,
      pickupAt,
      dispatchedAt: null,
      deliveredAt: null,
    },
    notes: d.notes ?? null,
    totals: {
      subtotal: money(totals.subtotal - totals.discountAmount),
      vat: money(totals.vatAmount),
      delivery: money(totals.deliveryFee),
      total: money(totals.total),
      currency: "NGN",
    },
  };

  // Claim the reference before writing anything, so two concurrent retries
  // of the same request can't both create the order.
  const { data: claim, error: claimError } = await admin
    .from("api_orders")
    .insert({
      partner_id: auth.partnerId,
      api_key_id: auth.keyId,
      environment: auth.environment,
      reference: d.reference,
      order_ref: orderRef,
      sandbox: auth.environment === "test" ? order : null,
    })
    .select("id")
    .single();
  if (claimError) {
    if (claimError.code === "23505") {
      const { data: winner } = await admin
        .from("api_orders")
        .select("order_ref")
        .eq("partner_id", auth.partnerId)
        .eq("environment", auth.environment)
        .eq("reference", d.reference)
        .maybeSingle();
      return duplicate(d.reference, (winner?.order_ref as string) ?? "");
    }
    console.error("[api/orders] claim failed:", claimError.message);
    return fail(503, "orders_unavailable", "Orders are temporarily unavailable.");
  }

  // Sandbox: everything checked and priced, nothing real touched.
  if (auth.environment === "test") return { ok: true, status: 201, order };

  const { error: insertError } = await admin.from("orders").insert(
    lines.map(({ product, quantity }, i) => {
      const t = totals.perLine[i];
      return {
        partner_id: auth.partnerId,
        order_ref: orderRef,
        customer_name: d.customer.name,
        customer_phone: d.customer.phone ?? null,
        customer_email: d.customer.email ?? null,
        delivery_address: d.customer.address ?? null,
        notes: d.notes ?? null,
        product_id: product.id,
        product_name: product.name,
        quantity,
        unit_price: unitPrice(product),
        subtotal: t.subtotal,
        discount_type: null,
        discount_value: 0,
        discount_amount: t.discountAmount,
        vat_rate: vatRates[i],
        vat_amount: t.vatAmount,
        delivery_fee: t.deliveryFee,
        total: t.total,
        location: product.location,
        rider: delivery.rider,
        delivery_method: method,
        delivery_zone: delivery.zone,
        delivery_weight_kg: weightKg || null,
        delivery_billed_to: delivery.fee === 0 ? ("none" as const) : ("merchant" as const),
        pickup_at: pickupAt,
        status: "Reserved" as const,
        channel: "api" as const,
        // Unpaid until BNP confirms the money arrived; only admins mark it paid (0053).
        payment_status: "pending" as const,
        placed_at: now,
      };
    }),
  );

  if (insertError) {
    // Free the reference so the integrator can retry once the cause is fixed.
    await admin.from("api_orders").delete().eq("id", claim.id);
    if (insertError.code === "P0001") return fail(403, "account_on_hold", insertError.message);
    console.error("[api/orders] insert failed:", insertError.message);
    return fail(503, "orders_unavailable", "The order could not be created. Please retry.");
  }

  // Inserting Reserved lines makes the database allocate the stock
  // (orders_apply_stock, migration 0022). Alerts go out after the response.
  after(() => sendQueuedLowStockAlerts());
  after(() =>
    alertFulfillmentCenters({
      partnerId: auth.partnerId,
      fulfilment: fulfilmentOf(method),
      merchantName: (partner.business_name as string) ?? "A merchant",
      orderRef,
      customerName: d.customer.name,
      lines: lines.map(({ product, quantity }, i) => ({
        product_name: product.name as string,
        quantity,
        total: totals.perLine[i].total,
      })),
      source: "api",
      delivery: pickupAt
        ? `Walk-in collection, ${new Date(pickupAt).toLocaleString("en-NG", {
            timeZone: "Africa/Lagos",
            weekday: "short",
            day: "numeric",
            month: "short",
            hour: "numeric",
            minute: "2-digit",
          })}`
        : delivery.label,
    }),
  );

  return { ok: true, status: 201, order };
}

function duplicate(reference: string, orderRef: string): CreateOrderResult {
  return fail(
    409,
    "duplicate_reference",
    `An order with reference "${reference}" already exists (${orderRef}). Fetch it with GET /api/v1/orders/${orderRef}.`,
  );
}
