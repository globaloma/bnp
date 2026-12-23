"use client";

import { useActionState, useMemo, useState } from "react";
import { FileWarning, PackageX, Plus, RotateCcw, ThumbsUp } from "lucide-react";
import { toast } from "sonner";
import type { Order, ReturnClaim } from "@/types/db";
import { CLAIM_KINDS } from "@/types/db";
import { formatDate, naira } from "@/lib/format";
import { groupOrdersByRef } from "@/lib/orders";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, ReturnStatusBadge, Panel, StatCard } from "@/components/dashboard/ui";
import { ImageUploadField } from "@/components/dashboard/image-upload";
import { fileReturn } from "./actions";
import type { ActionResult } from "@/lib/schemas/return";

const fieldClass =
  "h-10 w-full rounded-md border border-stone bg-white px-3 text-sm text-navy outline-none focus-visible:border-teal focus-visible:ring-2 focus-visible:ring-teal/25";
const labelClass = "mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-graphite";

const LEFT = ["Dispatched", "Delivered", "Returned", "Damaged"];

type OrderGroup = { ref: string; lines: Order[] };

const kindLabel = (k: string) => CLAIM_KINDS.find((c) => c.value === k)?.label ?? "Claim";

export function ReturnsClient({
  returns,
  orders,
  since,
}: {
  returns: ReturnClaim[];
  orders: Order[];
  /** Start of the 30-day window for the return rate (ms). */
  since: number;
}) {
  const [claimFor, setClaimFor] = useState<string | null>(null);

  const groups = useMemo<OrderGroup[]>(
    () => [...groupOrdersByRef(orders).entries()].map(([ref, lines]) => ({ ref, lines })),
    [orders],
  );
  const returned = groups.filter((g) => g.lines.some((l) => l.status === "Returned"));
  const damaged = groups.filter((g) => g.lines.some((l) => l.status === "Damaged"));
  const claimable = groups.filter((g) => g.lines.some((l) => LEFT.includes(l.status)));

  // Return rate over the last 30 days: of the orders that went out, how many came back.
  const recent = claimable.filter((g) => new Date(g.lines[0].placed_at).getTime() >= since);
  const recentReturned = recent.filter((g) => g.lines.some((l) => l.status === "Returned")).length;
  const rate = recent.length ? Math.round((recentReturned / recent.length) * 1000) / 10 : 0;
  const open = returns.filter((r) => r.status === "Under Review").length;

  return (
    <div>
      <div className="mb-5 flex flex-wrap gap-3">
        <StatCard label="Returned orders" value={returned.length} sub="all time" accent="gold" />
        <StatCard
          label="Return rate"
          value={`${rate}%`}
          sub={`${recentReturned} of ${recent.length} orders, last 30 days`}
          accent="teal"
        />
        <StatCard label="Damaged or lost" value={damaged.length} sub="after leaving the warehouse" accent="destructive" />
        <StatCard label="Claims in review" value={open} sub="BNP replies by email" accent="success" />
      </div>

      <div className="mb-5 flex justify-end">
        <Button size="lg" onClick={() => setClaimFor("")} disabled={claimable.length === 0}>
          <Plus className="size-4" />
          File a claim
        </Button>
      </div>

      <section className="mb-6">
        <h2 className="mb-2 text-sm font-semibold text-navy">Returned orders</h2>
        {returned.length === 0 ? (
          <EmptyState
            icon={<RotateCcw className="size-8" />}
            title="No returned orders"
            body="Orders the warehouse marks Returned show here. Their stock goes straight back into your inventory."
          />
        ) : (
          <div className="flex flex-col gap-2">
            {returned.map((g) => (
              <OrderRow key={g.ref} group={g} note="Back in your inventory" onClaim={() => setClaimFor(g.ref)} />
            ))}
          </div>
        )}
      </section>

      {damaged.length > 0 ? (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold text-navy">Damaged or lost</h2>
          <div className="flex flex-col gap-2">
            {damaged.map((g) => (
              <OrderRow key={g.ref} group={g} note="Not back in stock" tone="destructive" onClaim={() => setClaimFor(g.ref)} />
            ))}
          </div>
        </section>
      ) : null}

      <section>
        <h2 className="mb-2 text-sm font-semibold text-navy">Your claims</h2>
        {returns.length === 0 ? (
          <EmptyState
            icon={<ThumbsUp className="size-8" />}
            title="No claims filed"
            body="If something went wrong with an order after it left the warehouse, file a claim and BNP will review it."
          />
        ) : (
          <div className="flex flex-col gap-3">
            {returns.map((r) => (
              <Panel
                key={r.id}
                accent={
                  r.status === "Under Review"
                    ? "gold"
                    : r.status === "Approved" || r.status === "Resolved"
                      ? "success"
                      : r.status === "Rejected"
                        ? "destructive"
                        : "none"
                }
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-mono text-xs font-semibold text-teal">
                      {r.return_ref} · {r.order_ref}
                    </div>
                    <div className="mt-0.5 text-sm font-semibold text-navy">{kindLabel(r.kind)}</div>
                    {r.product_name ? <div className="text-xs text-graphite">{r.product_name}</div> : null}
                    <p className="mt-1 max-w-md text-xs text-graphite">{r.reason}</p>
                    <div className="mt-1 text-[11px] text-mist">
                      Filed {formatDate(r.filed_at)}
                      {r.decided_at ? ` · decided ${formatDate(r.decided_at)}` : " · BNP is reviewing it"}
                    </div>
                    {r.decision_note ? (
                      <p className="mt-2 rounded-md bg-stone/50 px-2.5 py-1.5 text-xs text-navy">
                        <span className="font-semibold">BNP:</span> {r.decision_note}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <ReturnStatusBadge status={r.status} />
                    {r.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={r.image_url} alt="Claim evidence" className="size-14 rounded-md border border-stone object-cover" />
                    ) : null}
                  </div>
                </div>
              </Panel>
            ))}
          </div>
        )}
      </section>

      <Dialog open={claimFor !== null} onOpenChange={(o) => !o && setClaimFor(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>File a claim</DialogTitle>
          </DialogHeader>
          {claimFor !== null ? (
            <ClaimForm
              groups={claimable}
              defaultRef={claimFor}
              defaultKind={damaged.some((g) => g.ref === claimFor) ? "damaged" : undefined}
              onDone={() => setClaimFor(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function OrderRow({
  group,
  note,
  tone = "gold",
  onClaim,
}: {
  group: OrderGroup;
  note: string;
  tone?: "gold" | "destructive";
  onClaim: () => void;
}) {
  const first = group.lines[0];
  const total = group.lines.reduce((s, l) => s + Number(l.total), 0);
  return (
    <Panel accent={tone}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-mono text-xs font-semibold text-teal">
            {group.ref} · {formatDate(first.placed_at)}
          </div>
          <div className="mt-0.5 text-sm font-semibold text-navy">{first.customer_name}</div>
          <div className="text-xs text-graphite">
            {group.lines.map((l) => `${l.product_name} × ${l.quantity}`).join(", ")} · {naira(total)}
          </div>
          <div className={cn("mt-1 inline-flex items-center gap-1 text-[11px] font-semibold", tone === "destructive" ? "text-destructive" : "text-success")}>
            {tone === "destructive" ? <PackageX className="size-3.5" /> : <RotateCcw className="size-3.5" />}
            {note}
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={onClaim}>
          <FileWarning className="size-3.5" />
          File a claim
        </Button>
      </div>
    </Panel>
  );
}

function ClaimForm({
  groups,
  defaultRef,
  defaultKind,
  onDone,
}: {
  groups: OrderGroup[];
  defaultRef: string;
  defaultKind?: string;
  onDone: () => void;
}) {
  const [state, formAction, pending] = useActionState<ActionResult | null, FormData>(async (prev, formData) => {
    const result = await fileReturn(prev, formData);
    if (result.ok) {
      toast.success("Claim filed. BNP will review it and email you.");
      onDone();
    }
    return result;
  }, null);

  const errors = state && !state.ok ? state.fieldErrors : undefined;

  return (
    <form action={formAction} className="flex flex-col gap-3.5">
      <div>
        <label className={labelClass}>Order *</label>
        <select name="orderRef" required defaultValue={defaultRef} className={cn(fieldClass, "appearance-none")}>
          <option value="">Select an order</option>
          {groups.map((g) => (
            <option key={g.ref} value={g.ref}>
              {g.ref}, {g.lines[0].customer_name} ({g.lines.map((l) => l.product_name).join(", ").slice(0, 60)})
            </option>
          ))}
        </select>
        {errors?.orderRef ? <p className="mt-1 text-xs text-destructive">{errors.orderRef[0]}</p> : null}
      </div>

      <div>
        <label className={labelClass}>What happened? *</label>
        <select name="kind" required defaultValue={defaultKind ?? ""} className={cn(fieldClass, "appearance-none")}>
          <option value="">Choose one</option>
          {CLAIM_KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
        {errors?.kind ? <p className="mt-1 text-xs text-destructive">{errors.kind[0]}</p> : null}
      </div>

      <div>
        <label className={labelClass}>Details *</label>
        <textarea
          name="reason"
          required
          rows={3}
          className={cn(fieldClass, "h-auto resize-y py-2")}
          placeholder="What went wrong, and what you'd like BNP to do"
        />
        {errors?.reason ? <p className="mt-1 text-xs text-destructive">{errors.reason[0]}</p> : null}
      </div>

      <div>
        <label className={labelClass}>Photo evidence</label>
        <ImageUploadField bucket="claim-images" name="imageUrl" />
      </div>

      {state && !state.ok && !state.fieldErrors ? <p className="text-xs text-destructive">{state.error}</p> : null}

      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? "Filing" : "File claim"}
      </Button>
    </form>
  );
}
