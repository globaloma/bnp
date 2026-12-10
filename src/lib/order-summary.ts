import type { Order } from "@/types/db";

// Shared helpers for the merchant's monthly order summary: used both by the
// in-dashboard download and by the automatic monthly email. Kept free of
// server-only imports so the client can build the same CSV.

const LAGOS = "Africa/Lagos";

/** "YYYY-MM" for the Lagos calendar month a timestamp falls in. */
export function lagosMonthKey(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString("en-CA", { timeZone: LAGOS }).slice(0, 7);
}

/** First day of a "YYYY-MM" key, as "YYYY-MM-DD" (a DB date). */
export function monthKeyToDate(key: string): string {
  return `${key}-01`;
}

/** "November 2026" from a "YYYY-MM" key. */
export function monthLabel(key: string): string {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-NG", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Orders placed within the given Lagos month. */
export function ordersForMonth(orders: Order[], key: string): Order[] {
  return orders.filter((o) => lagosMonthKey(o.placed_at) === key);
}

/** Distinct Lagos months that have at least one order, newest first. */
export function monthsWithOrders(orders: Order[]): string[] {
  return [...new Set(orders.map((o) => lagosMonthKey(o.placed_at)))].sort().reverse();
}

export type OrderSummaryStats = {
  /** Distinct order refs (a multi-item order counts once). */
  orders: number;
  /** Order lines. */
  items: number;
  units: number;
  /** Distinct refs with every tracked line delivered — here, any delivered line. */
  delivered: number;
  totalValue: number;
};

export function summarizeOrders(orders: Order[]): OrderSummaryStats {
  const refs = new Set<string>();
  const deliveredRefs = new Set<string>();
  let units = 0;
  let totalValue = 0;
  for (const o of orders) {
    refs.add(o.order_ref);
    if (o.status === "Delivered") deliveredRefs.add(o.order_ref);
    units += o.quantity;
    totalValue += Number(o.total ?? 0);
  }
  return {
    orders: refs.size,
    items: orders.length,
    units,
    delivered: deliveredRefs.size,
    totalValue,
  };
}

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function ymd(dateStr: string | null): string {
  return dateStr ? new Date(dateStr).toLocaleDateString("en-CA", { timeZone: LAGOS }) : "";
}

const COLUMNS: { header: string; value: (o: Order) => unknown }[] = [
  { header: "Order ref", value: (o) => o.order_ref },
  { header: "Placed", value: (o) => ymd(o.placed_at) },
  { header: "Delivered", value: (o) => ymd(o.delivered_at) },
  { header: "Customer", value: (o) => o.customer_name },
  { header: "Product", value: (o) => o.product_name },
  { header: "Qty", value: (o) => o.quantity },
  { header: "Unit price", value: (o) => Number(o.unit_price ?? 0) },
  { header: "Subtotal", value: (o) => Number(o.subtotal ?? 0) },
  { header: "Discount", value: (o) => Number(o.discount_amount ?? 0) },
  { header: "VAT", value: (o) => Number(o.vat_amount ?? 0) },
  { header: "Delivery fee", value: (o) => Number(o.delivery_fee ?? 0) },
  { header: "Total", value: (o) => Number(o.total ?? 0) },
  { header: "Status", value: (o) => o.status },
  { header: "Channel", value: (o) => o.channel },
  { header: "Location", value: (o) => o.location },
];

/** CSV of a month's orders (newest first) with a short totals header. */
export function buildOrderSummaryCsv(orders: Order[], label: string): string {
  const sorted = [...orders].sort(
    (a, b) => new Date(b.placed_at).getTime() - new Date(a.placed_at).getTime(),
  );
  const stats = summarizeOrders(sorted);
  const lines: string[] = [
    `Orders summary,${csvCell(label)}`,
    `Orders,${stats.orders}`,
    `Items,${stats.items}`,
    `Units,${stats.units}`,
    `Delivered,${stats.delivered}`,
    `Total value (NGN),${stats.totalValue}`,
    "",
    COLUMNS.map((c) => csvCell(c.header)).join(","),
    ...sorted.map((o) => COLUMNS.map((c) => csvCell(c.value(o))).join(",")),
  ];
  return lines.join("\r\n");
}

export function summaryFileName(key: string): string {
  return `bnp-orders-${key}.csv`;
}
