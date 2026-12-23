"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import {
  BadgeCheck,
  Bike,
  Check,
  CheckCircle2,
  Download,
  ListChecks,
  Mail,
  MessageCircle,
  PackageSearch,
  Phone,
  Printer,
  RotateCcw,
  Truck,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { OrderStatus } from "@/types/db";
import { printPackageLabel } from "@/lib/package-label";
import { LOCATIONS } from "@/types/db";
import { naira, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { orderJourney, JOURNEY_FILTERS, type Journey } from "@/lib/order-journey";
import { methodLabel } from "@/lib/delivery-methods";
import { EmptyState, Panel } from "@/components/dashboard/ui";
import { Button } from "@/components/ui/button";
import { FulfilmentTag, JourneyBadge, JourneyTracker } from "@/components/dashboard/order-journey";
import { setDeliveryBillingAsFc, setDeliveryProgressAsFc, updateOrderStatusAsFc } from "./actions";
import {
  acceptOrder,
  assignRider,
  declineOrder,
  markDelivered,
  markInTransit,
  markPickedUp,
  pickForCollection,
  deleteOrderAsFc,
  resendOrder,
  setOrderPaid,
} from "./journey-actions";
import { paymentLabel } from "@/lib/order-status";
import { DeliveryProgressControl } from "@/components/dashboard/delivery-progress";
import type { OrderWithMerchant } from "@/lib/data/fulfillment-center";
import { buildReceiptPdf, shareReceiptOnWhatsApp } from "@/lib/receipt-pdf";
import { EmailReceiptForm } from "@/components/dashboard/email-receipt-form";

type OrderGroup = { key: string; lines: OrderWithMerchant[]; journey: Journey };

const selectClass = "h-9 rounded-md border border-stone bg-card px-3 text-xs font-semibold text-navy";

export function FcOrdersClient({ orders, isAdmin = false }: { orders: OrderWithMerchant[]; isAdmin?: boolean }) {
  const [typeFilter, setTypeFilter] = useState<"All" | "delivery" | "pickup">("All");
  const [stageFilter, setStageFilter] = useState<"All" | "Needs action" | (typeof JOURNEY_FILTERS)[number]>("All");
  const [locFilter, setLocFilter] = useState<"All" | (typeof LOCATIONS)[number]>("All");
  const [merchantFilter, setMerchantFilter] = useState<"All" | string>("All");

  const merchants = useMemo(() => Array.from(new Set(orders.map((o) => o.merchant_name))).sort(), [orders]);

  // One card per order: refs are unique per merchant.
  const groups = useMemo<OrderGroup[]>(() => {
    const map = new Map<string, OrderWithMerchant[]>();
    for (const o of orders) {
      const key = `${o.partner_id}:${o.order_ref}`;
      map.set(key, [...(map.get(key) ?? []), o]);
    }
    return [...map].map(([key, lines]) => ({ key, lines, journey: orderJourney(lines) }));
  }, [orders]);

  const visible = useMemo(
    () =>
      groups.filter(({ lines, journey }) => {
        const first = lines[0];
        const needsAction = journey.label === "Order placed";
        return (
          (typeFilter === "All" || journey.fulfilment === typeFilter) &&
          (stageFilter === "All" || (stageFilter === "Needs action" ? needsAction : journey.label === stageFilter)) &&
          (locFilter === "All" || first.location === locFilter) &&
          (merchantFilter === "All" || first.merchant_name === merchantFilter)
        );
      }),
    [groups, typeFilter, stageFilter, locFilter, merchantFilter],
  );

  const waiting = groups.filter((g) => g.journey.label === "Order placed").length;

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["All", "All orders"],
              ["delivery", "Delivery"],
              ["pickup", "Pickup"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              onClick={() => setTypeFilter(value)}
              className={cn(
                "rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors",
                typeFilter === value
                  ? "border-navy bg-navy text-white"
                  : "border-stone bg-card text-graphite hover:border-teal/40",
              )}
            >
              {label}
            </button>
          ))}
          {waiting > 0 ? (
            <button
              onClick={() => setStageFilter(stageFilter === "Needs action" ? "All" : "Needs action")}
              className={cn(
                "rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors",
                stageFilter === "Needs action"
                  ? "border-gold bg-gold text-navy"
                  : "border-gold/60 bg-gold/10 text-navy hover:bg-gold/20",
              )}
            >
              {waiting} waiting to accept
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value as typeof stageFilter)}
            className={selectClass}
            aria-label="Stage"
          >
            <option value="All">All stages</option>
            <option value="Needs action">Waiting to accept</option>
            {JOURNEY_FILTERS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={merchantFilter}
            onChange={(e) => setMerchantFilter(e.target.value)}
            className={selectClass}
            aria-label="Merchant"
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
            onChange={(e) => setLocFilter(e.target.value as typeof locFilter)}
            className={selectClass}
            aria-label="Warehouse"
          >
            <option value="All">All locations</option>
            {LOCATIONS.map((l) => (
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
          {visible.map((g) => (
            <OrderCard key={g.key} lines={g.lines} journey={g.journey} isAdmin={isAdmin} />
          ))}
        </div>
      )}
    </div>
  );
}

const ACCENT: Record<Journey["tone"], "gold" | "teal" | "none" | "destructive"> = {
  waiting: "gold",
  active: "teal",
  done: "none",
  problem: "destructive",
  stopped: "none",
};

function OrderCard({ lines, journey, isAdmin }: { lines: OrderWithMerchant[]; journey: Journey; isAdmin: boolean }) {
  const first = lines[0];
  const live = lines.filter((l) => l.status !== "Cancelled");
  const [isPending, startTransition] = useTransition();
  const [receiptBusy, setReceiptBusy] = useState<"pdf" | "whatsapp" | null>(null);
  const [emailing, setEmailing] = useState(false);

  const total = lines.reduce((s, l) => s + (l.status === "Cancelled" ? 0 : Number(l.total)), 0);
  const deliveryFee = lines.reduce((s, l) => s + Number(l.delivery_fee), 0);
  const status = live[0]?.status ?? first.status;

  const makePdf = () => buildReceiptPdf({ orderRef: first.order_ref, lines, merchantName: first.merchant_name });

  function downloadReceipt() {
    setReceiptBusy("pdf");
    try {
      makePdf().save(`${first.order_ref}.pdf`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create the receipt");
    } finally {
      setReceiptBusy(null);
    }
  }

  async function sendOnWhatsApp() {
    setReceiptBusy("whatsapp");
    try {
      const outcome = await shareReceiptOnWhatsApp({ orderRef: first.order_ref, lines, makePdf });
      if (outcome === "downloaded") {
        toast.success("Receipt downloaded. Drag the PDF into the WhatsApp chat that just opened.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not share the receipt");
    } finally {
      setReceiptBusy(null);
    }
  }

  function printLabel() {
    printPackageLabel({
      packageCode: `${first.merchant_code}-${first.order_ref}`,
      orderRef: first.order_ref,
      merchantName: first.merchant_name,
      customerName: first.customer_name,
      customerPhone: first.customer_phone,
      deliveryAddress: first.delivery_address,
      rider: first.rider,
      location: first.location,
      placedAt: first.placed_at,
      items: live.map((l) => ({ name: l.product_name, quantity: l.quantity })),
    });
  }

  const handPaid = first.channel !== "storefront" && first.channel !== "marketplace";
  function togglePaid() {
    const paid = first.payment_status !== "paid";
    startTransition(async () => {
      const r = await setOrderPaid(first.partner_id, first.order_ref, paid);
      if (r.ok) toast.success(r.message);
      else toast.error(r.error);
    });
  }

  /** Cancel / Returned / Damaged apply to every line still on the order. */
  function setAll(next: OrderStatus) {
    startTransition(async () => {
      for (const l of live) {
        const r = await updateOrderStatusAsFc(l.id, next);
        if (!r.ok) {
          toast.error(r.error);
          return;
        }
      }
      toast.success(`${first.order_ref} marked ${next}.`);
    });
  }

  function onBillingChange(billedTo: "merchant" | "customer" | "none") {
    startTransition(async () => {
      const feeLine = lines.find((l) => Number(l.delivery_fee) > 0) ?? first;
      const result = await setDeliveryBillingAsFc(feeLine.id, billedTo);
      if (result.ok) toast.success("Delivery billing updated.");
      else toast.error(result.error);
    });
  }

  const how = journey.fulfilment === "pickup"
    ? first.delivery_method === "own_rider"
      ? "Merchant's rider collects"
      : first.pickup_at
        ? `Customer collects ${new Date(first.pickup_at).toLocaleString("en-NG", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`
        : "Customer collects"
    : `${methodLabel(first.delivery_method)}${first.delivery_zone ? `, ${first.delivery_zone}` : ""}`;

  const moreOptions: OrderStatus[] =
    status === "Reserved" || status === "Picking" || status === "Packed" || status === "Created"
      ? journey.label === "Order placed"
        ? []
        : ["Cancelled"]
      : status === "Dispatched" || status === "Delivered"
        ? ["Returned", "Damaged"]
        : [];

  // Warehouse staff delete orders still in the building (or cancelled);
  // admins can delete any order.
  const IN_BUILDING = ["Created", "Reserved", "Picking", "Packed", "Cancelled"];
  const canDelete = isAdmin || lines.every((l) => IN_BUILDING.includes(l.status));
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  function removeOrder() {
    startTransition(async () => {
      const r = await deleteOrderAsFc(first.partner_id, first.order_ref);
      if (r.ok) toast.success(r.message);
      else toast.error(r.error);
      setConfirmingDelete(false);
    });
  }

  return (
    <Panel accent={ACCENT[journey.tone]}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-mono text-xs font-semibold text-teal">
            {first.order_ref} · {formatDate(first.placed_at)}
          </div>
          <div className="mt-0.5 text-sm font-semibold text-navy">{first.customer_name}</div>
          <div className="text-[11px] text-mist">
            {first.merchant_name} · {first.location} · {how}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <PaymentTag status={first.payment_status} />
          <FulfilmentTag journey={journey} />
          <JourneyBadge journey={journey} />
        </div>
      </div>

      <JourneyTracker journey={journey} className="mt-4" />

      <ul className="mt-4 divide-y divide-stone rounded-md border border-stone text-xs">
        {lines.map((l) => (
          <li key={l.id} className={cn("flex items-center justify-between gap-3 px-3 py-2", l.status === "Cancelled" && "text-mist line-through")}>
            <span className="min-w-0 truncate text-navy">
              {l.product_name} × {l.quantity}
            </span>
            <span className="shrink-0 text-graphite">{naira(Number(l.total))}</span>
          </li>
        ))}
        <li className="flex items-center justify-between px-3 py-2 font-semibold text-navy">
          <span>Total{deliveryFee > 0 ? ` (incl. ${naira(deliveryFee)} delivery)` : ""}</span>
          <span>{naira(total)}</span>
        </li>
      </ul>

      {first.delivery_address && journey.fulfilment === "delivery" ? (
        <p className="mt-2 text-xs text-graphite">
          <span className="font-semibold text-navy">Deliver to:</span> {first.delivery_address}
          {first.customer_phone ? ` · ${first.customer_phone}` : ""}
        </p>
      ) : null}

      {journey.rider ? (
        <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-graphite">
          <Bike className="size-3.5 text-teal" />
          <span className="font-semibold text-navy">{journey.rider.name}</span>
          {journey.rider.phone ? (
            <a href={`tel:${journey.rider.phone}`} className="inline-flex items-center gap-1 text-teal-700 hover:underline">
              <Phone className="size-3" />
              {journey.rider.phone}
            </a>
          ) : null}
        </p>
      ) : null}

      {journey.exception === "declined" ? (
        <p className="mt-3 rounded-md bg-stone/60 px-3 py-2 text-xs text-graphite">
          <span className="font-semibold text-navy">Declined:</span> {journey.declinedReason}
        </p>
      ) : null}

      <NextStep lines={lines} journey={journey} />

      {status === "Dispatched" && journey.fulfilment === "delivery" ? (
        <div className="mt-3 border-t border-stone pt-3">
          <DeliveryProgressControl
            order={live[0]}
            onSet={(progress, note) => setDeliveryProgressAsFc(first.partner_id, first.order_ref, progress, note)}
          />
        </div>
      ) : null}

      {deliveryFee > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stone pt-3">
          <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-mist">
            Delivery {naira(deliveryFee)} — covered by
          </span>
          <select
            value={(lines.find((l) => Number(l.delivery_fee) > 0) ?? first).delivery_billed_to}
            disabled={isPending || status === "Delivered" || status === "Cancelled"}
            onChange={(e) => onBillingChange(e.target.value as "merchant" | "customer" | "none")}
            className="h-8 rounded-md border border-stone bg-card px-2 text-xs disabled:opacity-50"
          >
            <option value="merchant">BNP (bill the merchant)</option>
            <option value="customer">Customer paid</option>
            <option value="none">Merchant handles it</option>
          </select>
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stone pt-3">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-mist">Receipt</span>
        <button type="button" onClick={downloadReceipt} disabled={receiptBusy !== null} className={smallButton}>
          <Download className="size-3.5" />
          {receiptBusy === "pdf" ? "Creating" : "PDF"}
        </button>
        <button type="button" onClick={sendOnWhatsApp} disabled={receiptBusy !== null} className={smallButton}>
          <MessageCircle className="size-3.5" />
          {receiptBusy === "whatsapp" ? "Preparing" : "WhatsApp"}
        </button>
        <button type="button" onClick={() => setEmailing(true)} disabled={emailing} className={smallButton}>
          <Mail className="size-3.5" />
          Email
        </button>
        {status === "Packed" || status === "Dispatched" ? (
          <button type="button" onClick={printLabel} className={smallButton}>
            <Printer className="size-3.5" />
            Package label
          </button>
        ) : null}
        {isAdmin && handPaid && status !== "Cancelled" ? (
          <button
            type="button"
            onClick={togglePaid}
            disabled={isPending}
            className={cn(
              smallButton,
              first.payment_status === "paid" ? "" : "border-success/50 text-success hover:text-success",
              moreOptions.length === 0 && !canDelete && "ml-auto",
            )}
          >
            <BadgeCheck className="size-3.5" />
            {first.payment_status === "paid" ? "Mark unpaid" : "Mark paid"}
          </button>
        ) : null}
        {moreOptions.length > 0 || canDelete ? (
          <select
            value=""
            disabled={isPending}
            onChange={(e) => {
              const v = e.target.value;
              if (v === "__delete") setConfirmingDelete(true);
              else if (v) setAll(v as OrderStatus);
            }}
            className="ml-auto h-7 rounded-md border border-stone bg-card px-2 text-[11px] text-graphite"
            aria-label="More actions"
          >
            <option value="">More…</option>
            {moreOptions.map((s) => (
              <option key={s} value={s}>
                {s === "Cancelled" ? "Cancel order" : `Mark ${s.toLowerCase()}`}
              </option>
            ))}
            {canDelete ? <option value="__delete">Delete order</option> : null}
          </select>
        ) : null}
        {confirmingDelete ? (
          <div className="mt-1 flex w-full flex-wrap items-center gap-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <span className="flex-1">
              Delete {first.order_ref} permanently? Any stock it holds is released. This can&apos;t be undone.
            </span>
            <Button size="sm" variant="destructive" disabled={isPending} onClick={removeOrder}>
              Delete
            </Button>
            <Button size="sm" variant="ghost" disabled={isPending} onClick={() => setConfirmingDelete(false)}>
              Keep it
            </Button>
          </div>
        ) : null}
        {emailing ? (
          <div className="mt-1 w-full">
            <EmailReceiptForm
              partnerId={first.partner_id}
              orderRef={first.order_ref}
              defaultEmail={lines.find((l) => l.customer_email)?.customer_email ?? null}
              makePdf={makePdf}
              onDone={() => setEmailing(false)}
            />
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

const smallButton =
  "inline-flex h-7 items-center gap-1.5 rounded-md border border-stone bg-card px-2.5 text-[11px] font-semibold text-graphite transition-colors hover:border-teal/40 hover:text-teal-700 disabled:opacity-50";

/** The one thing to do next on this order, as a clear button. */
export function NextStep({
  lines,
  journey,
  startDeclining = false,
  onDone,
}: {
  lines: OrderWithMerchant[];
  journey: Journey;
  /** Open with the decline reason box showing (the email Decline button). */
  startDeclining?: boolean;
  onDone?: () => void;
}) {
  const first = lines[0];
  const [pending, start] = useTransition();
  const [declining, setDeclining] = useState(startDeclining);
  const [reason, setReason] = useState("");
  const [riderName, setRiderName] = useState("");
  const [riderPhone, setRiderPhone] = useState("");

  const run = (fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>) =>
    start(async () => {
      const r = await fn();
      if (r.ok) {
        toast.success(r.message);
        onDone?.();
      } else toast.error(r.error);
    });

  const p = first.partner_id;
  const ref = first.order_ref;
  const box = "mt-4 flex flex-wrap items-center gap-2 rounded-lg bg-navy/[0.04] p-3";
  const hint = "w-full text-xs text-graphite sm:w-auto sm:flex-1";

  if (journey.exception === "declined" || journey.exception === "cancelled") return null;

  switch (journey.label) {
    case "Order placed":
      return (
        <div className={box}>
          {declining ? (
            <>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={300}
                placeholder="Why are you declining? The merchant sees this."
                className="h-9 min-w-56 flex-1 rounded-md border border-stone bg-white px-3 text-sm"
              />
              <Button variant="destructive" disabled={pending || reason.trim().length < 3} onClick={() => run(() => declineOrder(p, ref, reason))}>
                Decline order
              </Button>
              <Button variant="ghost" disabled={pending} onClick={() => setDeclining(false)}>
                Back
              </Button>
            </>
          ) : (
            <>
              <span className={hint}>New order. Accept it to start, or decline it (its stock goes back to the merchant).</span>
              <Button disabled={pending} onClick={() => run(() => acceptOrder(p, ref))}>
                <Check />
                Accept
              </Button>
              <Button variant="outline" disabled={pending} onClick={() => setDeclining(true)}>
                <X />
                Decline
              </Button>
            </>
          )}
        </div>
      );

    case "Accepted":
      if (journey.fulfilment === "pickup") {
        return (
          <div className={box}>
            <span className={hint}>Collect the items from their bins, then mark them picked.</span>
            <Link href={`/fc/picking/${first.id}`} className="text-xs font-semibold text-teal-700 hover:underline">
              Open pick list
            </Link>
            <Button disabled={pending} onClick={() => run(() => pickForCollection(p, ref))}>
              <ListChecks />
              Picked
            </Button>
          </div>
        );
      }
      return (
        <div className={box}>
          <span className="w-full text-xs text-graphite">Assign the rider taking this delivery.</span>
          <input
            value={riderName}
            onChange={(e) => setRiderName(e.target.value)}
            maxLength={80}
            placeholder="Rider's name"
            className="h-9 min-w-40 flex-1 rounded-md border border-stone bg-white px-3 text-sm"
          />
          <input
            value={riderPhone}
            onChange={(e) => setRiderPhone(e.target.value)}
            maxLength={30}
            inputMode="tel"
            placeholder="Rider's phone"
            className="h-9 min-w-40 flex-1 rounded-md border border-stone bg-white px-3 text-sm"
          />
          <Button
            disabled={pending || !riderName.trim() || !riderPhone.trim()}
            onClick={() => run(() => assignRider(p, ref, riderName, riderPhone))}
          >
            <Bike />
            Assign rider
          </Button>
        </div>
      );

    case "Rider assigned":
      return (
        <div className={box}>
          <span className={hint}>When the rider collects the parcel, mark it picked up. Items are taken from their bins.</span>
          <Button disabled={pending} onClick={() => run(() => markPickedUp(p, ref))}>
            <Truck />
            Picked up
          </Button>
        </div>
      );

    case "Picked up":
      return (
        <div className={box}>
          <span className={hint}>The rider has it.</span>
          <Button variant="outline" disabled={pending} onClick={() => run(() => markInTransit(p, ref))}>
            <Truck />
            In transit
          </Button>
          <Button disabled={pending} onClick={() => run(() => markDelivered(p, ref))}>
            <CheckCircle2 />
            Delivered
          </Button>
        </div>
      );

    case "In transit":
    case "Delivery failed":
      return (
        <div className={box}>
          <span className={hint}>{journey.label === "In transit" ? "On the way to the customer." : "Last attempt failed. Send it again or mark it returned."}</span>
          <Button disabled={pending} onClick={() => run(() => markDelivered(p, ref))}>
            <CheckCircle2 />
            Delivered
          </Button>
        </div>
      );

    case "Picking":
    case "Ready for collection":
    case "Collected":
      return (
        <div className={box}>
          <span className={hint}>
            {journey.readyForCollection ? "Ready. Mark it delivered when it's collected." : "Being picked."}
          </span>
          {!journey.readyForCollection ? (
            <Button variant="outline" disabled={pending} onClick={() => run(() => pickForCollection(p, ref))}>
              <ListChecks />
              Picked
            </Button>
          ) : null}
          <Button disabled={pending} onClick={() => run(() => markDelivered(p, ref))}>
            <CheckCircle2 />
            Collected (delivered)
          </Button>
        </div>
      );

    case "Returned":
      return (
        <div className={box}>
          <span className={hint}>
            Came back. Its stock is back in the merchant&apos;s inventory. Send it out again, or mark it delivered if
            it was marked returned by mistake.
          </span>
          <Button variant="outline" disabled={pending} onClick={() => run(() => resendOrder(p, ref))}>
            <RotateCcw />
            Send out again
          </Button>
          <Button disabled={pending} onClick={() => run(() => markDelivered(p, ref))}>
            <CheckCircle2 />
            Mark delivered
          </Button>
        </div>
      );

    default:
      return null;
  }
}

function PaymentTag({ status }: { status: OrderWithMerchant["payment_status"] }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide",
        status === "paid" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive",
      )}
    >
      {paymentLabel(status)}
    </span>
  );
}
