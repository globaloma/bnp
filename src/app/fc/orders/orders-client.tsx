"use client";

import { useMemo, useState, useTransition } from "react";
import { Download, Mail, MessageCircle, PackageSearch, Printer } from "lucide-react";
import { toast } from "sonner";
import type { OrderStatus } from "@/types/db";
import { STATUS_ACCENT, fcStatusOptions } from "@/lib/order-status";
import { printPackageLabel } from "@/lib/package-label";
import { ORDER_STATUSES, LOCATIONS } from "@/types/db";
import { naira, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EmptyState, OrderStatusBadge, Panel } from "@/components/dashboard/ui";
import { setDeliveryBillingAsFc, setDeliveryProgressAsFc, updateOrderStatusAsFc } from "./actions";
import { DeliveryProgressControl, DeliveryProgressTag } from "@/components/dashboard/delivery-progress";
import type { OrderWithMerchant } from "@/lib/data/fulfillment-center";
import { buildReceiptPdf, shareReceiptOnWhatsApp } from "@/lib/receipt-pdf";
import { EmailReceiptForm } from "@/components/dashboard/email-receipt-form";

export function FcOrdersClient({ orders }: { orders: OrderWithMerchant[] }) {
  const [statusFilter, setStatusFilter] = useState<"All" | OrderStatus>("All");
  const [locFilter, setLocFilter] = useState<"All" | (typeof LOCATIONS)[number]>(
    "All",
  );

  const merchants = useMemo(
    () => Array.from(new Set(orders.map((o) => o.merchant_name))).sort(),
    [orders],
  );
  const [merchantFilter, setMerchantFilter] = useState<"All" | string>("All");

  // Every line of each order, so a receipt covers the whole order even when
  // filters hide some of its lines. Order refs are per merchant.
  const linesByOrder = useMemo(() => {
    const map = new Map<string, OrderWithMerchant[]>();
    for (const o of orders) {
      const key = `${o.partner_id}:${o.order_ref}`;
      map.set(key, [...(map.get(key) ?? []), o]);
    }
    return map;
  }, [orders]);

  const visible = useMemo(() => {
    return orders.filter(
      (o) =>
        (statusFilter === "All" || o.status === statusFilter) &&
        (locFilter === "All" || o.location === locFilter) &&
        (merchantFilter === "All" || o.merchant_name === merchantFilter),
    );
  }, [orders, statusFilter, locFilter, merchantFilter]);

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(["All", ...ORDER_STATUSES] as const).map((s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                statusFilter === s
                  ? "border-navy bg-navy text-white"
                  : "border-stone bg-card text-graphite hover:border-teal/40",
              )}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={merchantFilter}
            onChange={(e) => setMerchantFilter(e.target.value)}
            className="h-9 rounded-md border border-stone bg-card px-2.5 text-xs font-medium text-graphite"
          >
            <option value="All">All merchants</option>
            {merchants.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <select
            value={locFilter}
            onChange={(e) =>
              setLocFilter(e.target.value as "All" | (typeof LOCATIONS)[number])
            }
            className="h-9 rounded-md border border-stone bg-card px-2.5 text-xs font-medium text-graphite"
          >
            {(["All", ...LOCATIONS] as const).map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={<PackageSearch className="size-8" />}
          title="No orders match"
          body="Try a different filter, or check back once merchants start receiving orders."
        />
      ) : (
        <div className="flex flex-col gap-3">
          {visible.map((order) => (
            <OrderRow
              key={order.id}
              order={order}
              orderLines={linesByOrder.get(`${order.partner_id}:${order.order_ref}`) ?? [order]}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const ACCENT = STATUS_ACCENT;

function OrderRow({
  order,
  orderLines,
}: {
  order: OrderWithMerchant;
  orderLines: OrderWithMerchant[];
}) {
  const [isPending, startTransition] = useTransition();
  const [receiptBusy, setReceiptBusy] = useState<"pdf" | "whatsapp" | null>(null);
  const [emailing, setEmailing] = useState(false);

  const makePdf = () =>
    buildReceiptPdf({
      orderRef: order.order_ref,
      lines: orderLines,
      merchantName: order.merchant_name,
    });

  function downloadReceipt() {
    setReceiptBusy("pdf");
    try {
      makePdf().save(`${order.order_ref}.pdf`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create the receipt");
    } finally {
      setReceiptBusy(null);
    }
  }

  async function sendOnWhatsApp() {
    setReceiptBusy("whatsapp");
    try {
      const outcome = await shareReceiptOnWhatsApp({ orderRef: order.order_ref, lines: orderLines, makePdf });
      if (outcome === "downloaded") {
        toast.success("Receipt downloaded. Drag the PDF into the WhatsApp chat that just opened.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not share the receipt");
    } finally {
      setReceiptBusy(null);
    }
  }

  const receiptButton =
    "inline-flex h-7 items-center gap-1.5 rounded-md border border-stone bg-card px-2.5 text-[11px] font-semibold text-graphite transition-colors hover:border-teal/40 hover:text-teal-700 disabled:opacity-50";

  function printLabel() {
    printPackageLabel({
      packageCode: `${order.merchant_code}-${order.order_ref}`,
      orderRef: order.order_ref,
      merchantName: order.merchant_name,
      customerName: order.customer_name,
      customerPhone: order.customer_phone,
      deliveryAddress: order.delivery_address,
      rider: order.rider,
      location: order.location,
      placedAt: order.placed_at,
      items: orderLines
        .filter((l) => l.status !== "Cancelled")
        .map((l) => ({ name: l.product_name, quantity: l.quantity })),
    });
  }

  function onStatusChange(status: OrderStatus) {
    startTransition(async () => {
      const result = await updateOrderStatusAsFc(order.id, status);
      if (!result.ok) toast.error(result.error);
      else if (status === "Packed" || status === "Dispatched") {
        // These act on the whole order: every item is picked from its bins.
        toast.success(`${order.order_ref} is now ${status}. All items were taken from their bins.`);
      }
    });
  }

  function onBillingChange(billedTo: "merchant" | "customer" | "none") {
    startTransition(async () => {
      const result = await setDeliveryBillingAsFc(order.id, billedTo);
      if (result.ok) toast.success("Delivery billing updated.");
      else toast.error(result.error);
    });
  }

  const hasDeliveryFee = Number(order.delivery_fee) > 0;
  const billingLocked = order.status === "Delivered" || order.status === "Cancelled";

  return (
    <Panel accent={ACCENT[order.status]}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="font-mono text-xs font-semibold text-teal">
            {order.order_ref} · {formatDate(order.placed_at)}
          </div>
          <div className="mt-0.5 text-sm font-semibold text-navy">
            {order.customer_name}
          </div>
          <div className="text-xs text-graphite">
            {order.product_name} × {order.quantity}, {naira(order.total)}
          </div>
          <div className="mt-1 text-[11px] text-mist">
            {order.merchant_name} · {order.location} · {order.rider}
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className="flex items-center gap-1.5">
            <DeliveryProgressTag order={order} />
            <OrderStatusBadge status={order.status} />
          </div>
          <select
            value={order.status}
            disabled={isPending}
            onChange={(e) => onStatusChange(e.target.value as OrderStatus)}
            className="h-8 rounded-md border border-stone bg-card px-2 text-xs"
          >
            {/* Packed and Dispatched pick the whole order from its bins first (0049). */}
            {fcStatusOptions(order.status).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {order.status === "Dispatched" ? (
        <div className="mt-3 border-t border-stone pt-3">
          <DeliveryProgressControl
            order={order}
            onSet={(progress, note) => setDeliveryProgressAsFc(order.partner_id, order.order_ref, progress, note)}
          />
        </div>
      ) : null}

      {hasDeliveryFee ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stone pt-3">
          <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-mist">
            Delivery {naira(Number(order.delivery_fee))} — covered by
          </span>
          <select
            value={order.delivery_billed_to}
            disabled={isPending || billingLocked}
            onChange={(e) => onBillingChange(e.target.value as "merchant" | "customer" | "none")}
            className="h-8 rounded-md border border-stone bg-card px-2 text-xs disabled:opacity-50"
          >
            <option value="merchant">BNP (bill the merchant)</option>
            <option value="customer">Customer paid</option>
            <option value="none">Merchant handles it</option>
          </select>
          {order.delivery_billed_to === "merchant" ? (
            <span className="rounded bg-gold/15 px-1.5 py-0.5 text-[10px] font-semibold text-gold-300">
              On merchant invoice
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stone pt-3">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-mist">
          Receipt{orderLines.length > 1 ? ` (${orderLines.length} items)` : ""}
        </span>
        <button type="button" onClick={downloadReceipt} disabled={receiptBusy !== null} className={receiptButton}>
          <Download className="size-3.5" />
          {receiptBusy === "pdf" ? "Creating" : "Download PDF"}
        </button>
        <button type="button" onClick={sendOnWhatsApp} disabled={receiptBusy !== null} className={receiptButton}>
          <MessageCircle className="size-3.5" />
          {receiptBusy === "whatsapp" ? "Preparing" : "WhatsApp"}
        </button>
        <button type="button" onClick={() => setEmailing(true)} disabled={emailing} className={receiptButton}>
          <Mail className="size-3.5" />
          Email
        </button>
        {order.status === "Packed" || order.status === "Dispatched" ? (
          <button type="button" onClick={printLabel} className={receiptButton}>
            <Printer className="size-3.5" />
            Package label
          </button>
        ) : null}
        {emailing ? (
          <div className="mt-1 w-full">
            <EmailReceiptForm
              partnerId={order.partner_id}
              orderRef={order.order_ref}
              defaultEmail={orderLines.find((l) => l.customer_email)?.customer_email ?? null}
              makePdf={makePdf}
              onDone={() => setEmailing(false)}
            />
          </div>
        ) : null}
      </div>
    </Panel>
  );
}
