"use client";

import { useActionState, useState, useTransition } from "react";
import { toast } from "sonner";
import { Download, MessageCircle, Mail, Pencil, Trash2, CreditCard } from "lucide-react";
import type { Order, OrderStatus } from "@/types/db";
import { merchantCanEdit, merchantStatusOptions, paymentLabel } from "@/lib/order-status";
import { naira } from "@/lib/format";
import { cn } from "@/lib/utils";
import { methodLabel } from "@/lib/delivery-methods";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { OrderStatusBadge } from "@/components/dashboard/ui";
import { buildReceiptPdf, shareReceiptOnWhatsApp } from "@/lib/receipt-pdf";
import { EmailReceiptForm } from "@/components/dashboard/email-receipt-form";
import { computeOrderTotals } from "@/lib/orders";
import {
  editOrder,
  deleteOrderLine,
  deleteOrderGroup,
  getOrderPaymentLink,
  updateOrderStatus,
  setDeliveryProgress,
} from "./actions";
import { DeliveryProgressControl } from "@/components/dashboard/delivery-progress";
import { orderJourney } from "@/lib/order-journey";
import { FulfilmentTag, JourneyBadge, JourneyTracker } from "@/components/dashboard/order-journey";
import type { ActionResult } from "@/lib/schemas/order";

const fieldClass =
  "h-9 w-full rounded-md border border-stone bg-white px-2.5 text-xs text-navy outline-none transition-colors focus-visible:border-teal focus-visible:ring-2 focus-visible:ring-teal/25";
const labelClass =
  "mb-1 block text-[10px] font-semibold uppercase tracking-[0.08em] text-graphite";

export function OrderDetail({
  orderRef,
  lines,
  chargesVat,
  onClose,
}: {
  orderRef: string;
  lines: Order[];
  chargesVat: boolean;
  onClose: () => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteLine, setConfirmDeleteLine] = useState<string | null>(null);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [pending, startTransition] = useTransition();
  const [downloading, setDownloading] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const [payingOnline, setPayingOnline] = useState(false);

  const first = lines[0];
  // Any goods line still out for delivery carries the delivery progress.
  const dispatched = lines.find((l) => l.status === "Dispatched" && l.product_id) ?? null;
  // BNP Shop orders were paid to BNP by the customer, so only BNP changes them.
  const shopOrder = first.channel === "marketplace";
  const canDeleteOrder =
    !shopOrder && lines.every((l) => merchantCanEdit(l.status) || l.status === "Cancelled");
  const subtotal = lines.reduce((sum, l) => sum + l.subtotal, 0);
  const discount = lines.reduce((sum, l) => sum + l.discount_amount, 0);
  const vat = lines.reduce((sum, l) => sum + l.vat_amount, 0);
  const delivery = lines.reduce((sum, l) => sum + l.delivery_fee, 0);
  const total = lines.reduce((sum, l) => sum + l.total, 0);

  function handleDeleteLine(orderId: string) {
    startTransition(async () => {
      const result = await deleteOrderLine(orderId);
      if (result.ok) {
        toast.success("Item removed");
        setConfirmDeleteLine(null);
        if (lines.length === 1) onClose();
      } else {
        toast.error(result.error);
      }
    });
  }

  function handleDeleteGroup() {
    startTransition(async () => {
      const result = await deleteOrderGroup(orderRef);
      if (result.ok) {
        toast.success("Order deleted");
        onClose();
      } else {
        toast.error(result.error);
      }
    });
  }

  async function handlePayOnline() {
    setPayingOnline(true);
    const result = await getOrderPaymentLink(orderRef);
    setPayingOnline(false);
    if (result.ok) {
      window.open(result.url, "_blank");
    } else {
      toast.error(result.error);
    }
  }

  async function makeReceiptPdf() {
    let payUrl: string | null = null;
    if (first.channel === "storefront" && first.payment_status === "pending") {
      const result = await getOrderPaymentLink(orderRef);
      if (result.ok) payUrl = result.url;
    }
    return buildReceiptPdf({ orderRef, lines, payUrl });
  }

  async function handleDownloadPdf() {
    setDownloading(true);
    try {
      const doc = await makeReceiptPdf();
      doc.save(`${orderRef}.pdf`);
    } finally {
      setDownloading(false);
    }
  }

  async function handleWhatsApp() {
    setSharing(true);
    try {
      const outcome = await shareReceiptOnWhatsApp({ orderRef, lines, makePdf: makeReceiptPdf });
      if (outcome === "downloaded") {
        toast.success("Receipt downloaded. Drag the PDF into the WhatsApp chat that just opened.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not share the receipt");
    } finally {
      setSharing(false);
    }
  }

  const journey = orderJourney(lines);

  return (
    <div className="flex max-h-[75vh] flex-col gap-4 overflow-y-auto pr-1">
      <div className="rounded-lg border border-stone bg-card p-3">
        <div className="mb-3 flex items-center justify-between gap-2">
          <FulfilmentTag journey={journey} />
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide",
                first.payment_status === "paid" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive",
              )}
              title={first.payment_status === "paid" ? undefined : "BNP marks this paid once your payment is confirmed."}
            >
              {paymentLabel(first.payment_status)}
            </span>
            <JourneyBadge journey={journey} />
          </div>
        </div>
        <JourneyTracker journey={journey} />
        {journey.rider ? (
          <p className="mt-3 text-xs text-graphite">
            <span className="font-semibold text-navy">Rider:</span> {journey.rider.name}
            {journey.rider.phone ? (
              <>
                {" · "}
                <a href={`tel:${journey.rider.phone}`} className="text-teal-700 hover:underline">
                  {journey.rider.phone}
                </a>
              </>
            ) : null}
          </p>
        ) : null}
        {journey.exception === "declined" ? (
          <p className="mt-3 rounded-md bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
            <span className="font-semibold">Declined by the warehouse:</span> {journey.declinedReason}. The stock is
            back in your available count.
          </p>
        ) : null}
      </div>
      <div className="rounded-lg border border-stone bg-card p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-navy">{first.customer_name}</span>
          {shopOrder ? (
            <span className="rounded-full bg-gold/20 px-2 py-0.5 text-[10px] font-semibold text-navy">BNP Shop</span>
          ) : null}
          {first.created_by ? (
            <span className="rounded-full bg-teal/10 px-2 py-0.5 text-[10px] font-semibold text-teal-700">
              Created by BNP
            </span>
          ) : null}
        </div>
        {first.customer_phone ? <div className="text-mist">{first.customer_phone}</div> : null}
        {first.customer_email ? <div className="text-mist">{first.customer_email}</div> : null}
        {first.delivery_address ? (
          <div className="mt-1 text-graphite">{first.delivery_address}</div>
        ) : null}
        {first.delivery_method ? (
          <div className="mt-1 text-graphite">
            <span className="font-semibold text-navy">{methodLabel(first.delivery_method)}</span>
            {first.delivery_zone ? `, ${first.delivery_zone}` : ""}
            {first.pickup_at
              ? `, collecting ${new Date(first.pickup_at).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`
              : ""}
            {first.tracking_number ? (
              <span>
                {" "}
                · tracking <span className="font-mono">{first.tracking_number}</span>
              </span>
            ) : null}
            {first.delivery_billed_to === "merchant" ? <span className="text-mist"> · on your BNP bill</span> : null}
          </div>
        ) : null}
        {first.notes ? (
          <div className="mt-1 text-graphite italic">&ldquo;{first.notes}&rdquo;</div>
        ) : null}
        {dispatched && !shopOrder ? (
          <div className="mt-2 border-t border-stone pt-2">
            <DeliveryProgressControl
              order={dispatched}
              onSet={(progress, note) => setDeliveryProgress(orderRef, progress, note)}
            />
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        {lines.map((line) =>
          editingId === line.id ? (
            merchantCanEdit(line.status) ? (
              <EditLineForm
                key={line.id}
                line={line}
                chargesVat={chargesVat}
                onDone={() => setEditingId(null)}
              />
            ) : (
              <StatusOnlyForm key={line.id} line={line} onDone={() => setEditingId(null)} />
            )
          ) : (
            <div key={line.id} className="rounded-lg border border-stone bg-card p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-medium text-navy">
                    {line.product_name} × {line.quantity}
                  </div>
                  <div className="text-[11px] text-mist">
                    {naira(line.unit_price)} each
                    {line.discount_amount > 0 ? ` · discount -${naira(line.discount_amount)}` : ""}
                    {line.vat_amount > 0 ? ` · VAT ${naira(line.vat_amount)}` : ""}
                    {line.delivery_fee > 0 ? ` · delivery ${naira(line.delivery_fee)}` : ""}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  {line.status === "Cancelled" ? <OrderStatusBadge status={line.status} /> : null}
                  <span className="text-sm font-semibold text-navy">{naira(line.total)}</span>
                </div>
              </div>
              <div className={shopOrder ? "hidden" : "mt-2 flex gap-3"}>
                <button
                  type="button"
                  onClick={() => setEditingId(line.id)}
                  className="flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:underline"
                >
                  <Pencil className="size-3" />
                  {merchantCanEdit(line.status) ? "Edit" : "Update status"}
                </button>
                {lines.length > 1 && merchantCanEdit(line.status) ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteLine(line.id)}
                    className="flex items-center gap-1 text-[11px] font-semibold text-destructive hover:underline"
                  >
                    <Trash2 className="size-3" />
                    Remove
                  </button>
                ) : null}
              </div>
            </div>
          ),
        )}
      </div>

      <div className="rounded-lg border border-stone bg-white p-3 text-sm">
        <div className="flex justify-between text-graphite">
          <span>Subtotal</span>
          <span>{naira(subtotal)}</span>
        </div>
        {discount > 0 ? (
          <div className="flex justify-between text-graphite">
            <span>Discount</span>
            <span>-{naira(discount)}</span>
          </div>
        ) : null}
        {vat > 0 ? (
          <div className="flex justify-between text-graphite">
            <span>VAT</span>
            <span>{naira(vat)}</span>
          </div>
        ) : null}
        {delivery > 0 ? (
          <div className="flex justify-between text-graphite">
            <span>Delivery</span>
            <span>{naira(delivery)}</span>
          </div>
        ) : null}
        <div className="mt-1.5 flex justify-between border-t border-stone pt-1.5 font-semibold text-navy">
          <span>Total</span>
          <span>{naira(total)}</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={downloading} onClick={handleDownloadPdf}>
          <Download className="size-3.5" />
          {downloading ? "Preparing..." : "PDF"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={sharing}
          onClick={handleWhatsApp}
        >
          <MessageCircle className="size-3.5" />
          {sharing ? "Preparing..." : "WhatsApp"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={emailing}
          onClick={() => setEmailing(true)}
        >
          <Mail className="size-3.5" />
          Email
        </Button>
        {first.channel === "storefront" && first.payment_status === "pending" ? (
          <Button type="button" variant="outline" size="sm" disabled={payingOnline} onClick={handlePayOnline}>
            <CreditCard className="size-3.5" />
            {payingOnline ? "Preparing..." : "Pay online"}
          </Button>
        ) : null}
        {canDeleteOrder ? (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={pending}
            onClick={() => setConfirmDeleteGroup(true)}
            className="ml-auto"
          >
            <Trash2 className="size-3.5" />
            Delete order
          </Button>
        ) : null}
      </div>

      {shopOrder ? (
        <p className="text-[11px] text-mist">
          A BNP Shop order: the customer paid BNP, and we pick, pack and deliver it from your stock. The sale goes into your
          wallet once it&apos;s delivered. To change or cancel it, contact the BNP team.
        </p>
      ) : !canDeleteOrder ? (
        <p className="text-[11px] text-mist">
          The warehouse has started on this order, so only its status can be updated here. To
          change or cancel it, contact the BNP team.
        </p>
      ) : null}

      {emailing ? (
        <div className="rounded-lg border border-stone bg-card p-3">
          <p className="mb-2 text-xs font-semibold text-navy">Email the receipt PDF to</p>
          <EmailReceiptForm
            partnerId={first.partner_id}
            orderRef={orderRef}
            defaultEmail={first.customer_email}
            makePdf={makeReceiptPdf}
            onDone={() => setEmailing(false)}
          />
        </div>
      ) : null}

      <Dialog open={confirmDeleteLine !== null} onOpenChange={(v) => !v && setConfirmDeleteLine(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Remove this item?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-graphite">
            This removes it from the order and restocks it. This can&apos;t be undone.
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirmDeleteLine(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={pending}
              onClick={() => confirmDeleteLine && handleDeleteLine(confirmDeleteLine)}
            >
              Remove
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmDeleteGroup} onOpenChange={setConfirmDeleteGroup}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete this order?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-graphite">
            This deletes every item in order {orderRef} and restocks them. This can&apos;t be
            undone.
          </p>
          <div className="mt-2 flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirmDeleteGroup(false)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" size="sm" disabled={pending} onClick={handleDeleteGroup}>
              Delete order
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function EditLineForm({
  line,
  chargesVat,
  onDone,
}: {
  line: Order;
  chargesVat: boolean;
  onDone: () => void;
}) {
  const [quantity, setQuantity] = useState(line.quantity);
  const [rider, setRider] = useState<string>(line.rider);
  const [discountType, setDiscountType] = useState<"" | "fixed" | "percentage">(
    line.discount_type ?? "",
  );
  const [discountValue, setDiscountValue] = useState(line.discount_value);
  const [deliveryFee, setDeliveryFee] = useState(line.delivery_fee);
  const boundAction = editOrder.bind(null, line.id);
  const [state, formAction, pending] = useActionState<ActionResult | null, FormData>(
    async (prev, formData) => {
      const result = await boundAction(prev, formData);
      if (result.ok) {
        toast.success("Order updated");
        onDone();
      }
      return result;
    },
    null,
  );

  const errors = state && !state.ok ? state.fieldErrors : undefined;
  const isOwnRider = rider === "Own Rider";
  // BNP delivery is fixed once booked (and billed to the merchant).
  const bnpDelivery = line.delivery_method !== null && line.delivery_method !== "own_rider";
  const totals = computeOrderTotals({
    unitPrice: line.unit_price,
    quantity,
    vatRate: chargesVat ? line.vat_rate : 0,
    discountType: discountType || undefined,
    discountValue,
    deliveryFee: bnpDelivery ? line.delivery_fee : isOwnRider ? deliveryFee : 0,
  });

  return (
    <form action={formAction} className="flex flex-col gap-2.5 rounded-lg border border-teal/30 bg-teal/5 p-3">
      <div>
        <label className={labelClass}>Customer name *</label>
        <input name="customerName" required defaultValue={line.customer_name} className={fieldClass} />
        {errors?.customerName ? (
          <p className="mt-1 text-[10px] text-destructive">{errors.customerName[0]}</p>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={labelClass}>Phone</label>
          <input name="customerPhone" defaultValue={line.customer_phone ?? ""} className={fieldClass} />
        </div>
        <div>
          <label className={labelClass}>Email</label>
          <input name="customerEmail" type="email" defaultValue={line.customer_email ?? ""} className={fieldClass} />
        </div>
      </div>

      <div>
        <label className={labelClass}>Address</label>
        <input name="deliveryAddress" defaultValue={line.delivery_address ?? ""} className={fieldClass} />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={labelClass}>Quantity</label>
          <input
            name="quantity"
            type="number"
            min="1"
            inputMode="numeric"
            value={quantity || ""}
            onChange={(e) => setQuantity(Math.max(0, parseInt(e.target.value, 10) || 0))}
            onBlur={() => quantity < 1 && setQuantity(1)}
            className={fieldClass}
          />
        </div>
        {bnpDelivery ? (
          <div>
            <input type="hidden" name="rider" value={line.rider} />
            <label className={labelClass}>Delivery</label>
            <div className="flex h-9 items-center text-xs text-graphite">{methodLabel(line.delivery_method)}</div>
          </div>
        ) : (
          <div>
            <label className={labelClass}>Rider</label>
            <select
              name="rider"
              value={rider}
              onChange={(e) => setRider(e.target.value)}
              className={cn(fieldClass, "appearance-none")}
            >
              <option>BNP Fleet</option>
              <option>Own Rider</option>
              <option>Pickup</option>
            </select>
          </div>
        )}
      </div>

      {isOwnRider && !bnpDelivery ? (
        <div>
          <label className={labelClass}>Delivery price (₦)</label>
          <input
            name="deliveryFee"
            type="number"
            min="0"
            step="0.01"
            value={deliveryFee}
            onChange={(e) => setDeliveryFee(Math.max(0, Number(e.target.value) || 0))}
            className={fieldClass}
          />
        </div>
      ) : null}

      <div>
        <label className={labelClass}>Status</label>
        <select name="status" defaultValue={line.status} className={cn(fieldClass, "appearance-none")}>
          {merchantStatusOptions(line.status).map((s: OrderStatus) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={labelClass}>Discount</label>
          <select
            name="discountType"
            value={discountType}
            onChange={(e) => setDiscountType(e.target.value as typeof discountType)}
            className={cn(fieldClass, "appearance-none")}
          >
            <option value="">No discount</option>
            <option value="fixed">Fixed (₦)</option>
            <option value="percentage">Percentage (%)</option>
          </select>
        </div>
        <div>
          <label className={labelClass}>Value</label>
          <input
            name="discountValue"
            type="number"
            min="0"
            step="0.01"
            value={discountValue}
            onChange={(e) => setDiscountValue(Math.max(0, Number(e.target.value) || 0))}
            disabled={!discountType}
            className={cn(fieldClass, !discountType && "opacity-50")}
          />
        </div>
      </div>

      <div>
        <label className={labelClass}>Notes</label>
        <textarea name="notes" rows={2} defaultValue={line.notes ?? ""} className={cn(fieldClass, "h-auto py-1.5")} />
      </div>

      <div className="rounded-md border border-stone bg-white p-2.5 text-xs">
        <div className="flex justify-between text-graphite">
          <span>Subtotal</span>
          <span>{naira(totals.subtotal)}</span>
        </div>
        {totals.discountAmount > 0 ? (
          <div className="flex justify-between text-graphite">
            <span>Discount</span>
            <span>-{naira(totals.discountAmount)}</span>
          </div>
        ) : null}
        {totals.vatAmount > 0 ? (
          <div className="flex justify-between text-graphite">
            <span>VAT</span>
            <span>{naira(totals.vatAmount)}</span>
          </div>
        ) : null}
        {totals.deliveryFee > 0 ? (
          <div className="flex justify-between text-graphite">
            <span>Delivery</span>
            <span>{naira(totals.deliveryFee)}</span>
          </div>
        ) : null}
        <div className="mt-1 flex justify-between border-t border-stone pt-1 font-semibold text-navy">
          <span>Total</span>
          <span>{naira(totals.total)}</span>
        </div>
      </div>

      {state && !state.ok && !state.fieldErrors ? (
        <p className="text-[10px] text-destructive">{state.error}</p>
      ) : null}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}

/**
 * For lines the warehouse has started: only the status can change, and only
 * to what a merchant may set (e.g. Delivered or Returned after dispatch).
 */
function StatusOnlyForm({ line, onDone }: { line: Order; onDone: () => void }) {
  const options = merchantStatusOptions(line.status);
  const [status, setStatus] = useState<OrderStatus>(line.status);
  const [pending, startTransition] = useTransition();

  function save() {
    startTransition(async () => {
      const result = await updateOrderStatus(line.id, status);
      if (result.ok) {
        toast.success("Status updated");
        onDone();
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-teal/30 bg-teal/5 p-3">
      <div className="text-sm font-medium text-navy">
        {line.product_name} × {line.quantity}
      </div>
      {options.length > 1 ? (
        <div>
          <label className={labelClass}>Status</label>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as OrderStatus)}
            className={cn(fieldClass, "appearance-none")}
          >
            {options.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <p className="text-xs text-graphite">
          This item is {line.status.toLowerCase()} at the warehouse. Its status will update as it
          moves through packing and dispatch.
        </p>
      )}
      <div className="flex gap-2">
        {options.length > 1 ? (
          <Button type="button" size="sm" disabled={pending || status === line.status} onClick={save}>
            {pending ? "Saving" : "Save status"}
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  );
}
