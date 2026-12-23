"use client";

import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Users, Boxes, MessageCircle, ExternalLink } from "lucide-react";
import type { Partner, PartnerStatus, PartnerStatusLog, StockEvent } from "@/types/db";
import { formatDate, naira, whatsappLink } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, Panel } from "@/components/dashboard/ui";
import { deleteMerchantAccount, setPartnerStatus, setSupervisor } from "@/app/admin/partners/actions";

type StatusFilter = "All" | PartnerStatus;
type AccountType = "Standard" | "Enterprise" | "Fulfillment center";
type TypeFilter = "All" | AccountType;

const STATUS_COLOR: Record<PartnerStatus, string> = {
  pending: "bg-gold text-navy",
  active: "bg-success text-white",
  suspended: "bg-destructive text-white",
};

const ROLE_LABEL: Record<Partner["role"], string> = {
  merchant: "Merchant",
  fulfillment_center: "Fulfillment center",
};

/** The account type we filter and group by: a merchant's plan, or a warehouse. */
function accountType(p: Partner): AccountType {
  if (p.role === "fulfillment_center") return "Fulfillment center";
  return p.plan_type === "enterprise" ? "Enterprise" : "Standard";
}

export function AdminPartnersClient({
  partners,
  statusLogByPartner,
  stockEvents,
}: {
  partners: Partner[];
  statusLogByPartner: Record<string, PartnerStatusLog>;
  stockEvents: StockEvent[];
}) {
  const [filter, setFilter] = useState<StatusFilter>("All");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("All");

  const counts: Record<StatusFilter, number> = {
    All: partners.length,
    pending: partners.filter((p) => p.status === "pending").length,
    active: partners.filter((p) => p.status === "active").length,
    suspended: partners.filter((p) => p.status === "suspended").length,
  };

  const typeCounts: Record<TypeFilter, number> = {
    All: partners.length,
    Standard: partners.filter((p) => accountType(p) === "Standard").length,
    Enterprise: partners.filter((p) => accountType(p) === "Enterprise").length,
    "Fulfillment center": partners.filter((p) => accountType(p) === "Fulfillment center").length,
  };

  const visible = useMemo(
    () =>
      partners.filter(
        (p) =>
          (filter === "All" || p.status === filter) &&
          (typeFilter === "All" || accountType(p) === typeFilter),
      ),
    [partners, filter, typeFilter],
  );

  const businessNameById = useMemo(
    () => new Map(partners.map((p) => [p.id, p.business_name])),
    [partners],
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">
        {(["All", "pending", "active", "suspended"] as const).map((s) => (
          <button
            key={s}
            onClick={() => setFilter(s)}
            className={cn(
              "rounded-full border px-3.5 py-1.5 text-xs font-semibold capitalize transition-colors",
              filter === s
                ? "border-navy bg-navy text-white"
                : "border-stone bg-card text-graphite hover:border-teal/40",
            )}
          >
            {s} {counts[s]}
          </button>
        ))}
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <span className="mr-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-mist">
          Account type
        </span>
        {(["All", "Standard", "Enterprise", "Fulfillment center"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTypeFilter(t)}
            className={cn(
              "rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors",
              typeFilter === t
                ? "border-teal bg-teal text-white"
                : "border-stone bg-card text-graphite hover:border-teal/40",
            )}
          >
            {t} {typeCounts[t]}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={<Users className="size-8" />}
          title="No partners here"
          body="Nobody matches this filter yet."
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-stone">
          <table className="w-full text-left text-sm">
            <thead className="bg-stone text-[11px] font-semibold uppercase tracking-[0.08em] text-graphite">
              <tr>
                <th className="px-4 py-2.5">Business</th>
                <th className="px-4 py-2.5">Role</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Joined</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone">
              {visible.map((partner) => (
                <PartnerRow
                  key={partner.id}
                  partner={partner}
                  latestStatusLog={statusLogByPartner[partner.id]}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-8">
        <h2 className="mb-3 text-sm font-semibold text-navy">Recent restocks</h2>
        {stockEvents.length === 0 ? (
          <EmptyState
            icon={<Boxes className="size-8" />}
            title="No restocks yet"
            body="When a merchant increases a product's stock, it'll show up here."
          />
        ) : (
          <Panel>
            <div className="flex flex-col divide-y divide-stone">
              {stockEvents.map((event) => (
                <div
                  key={event.id}
                  className="flex items-center justify-between py-2.5 text-sm first:pt-0 last:pb-0"
                >
                  <div>
                    <div className="font-medium text-navy">
                      {businessNameById.get(event.partner_id) ?? "Unknown partner"}
                    </div>
                    <div className="text-xs text-mist">
                      {event.product_name} · {formatDate(event.created_at)}
                    </div>
                  </div>
                  <span className="font-semibold text-success">
                    +{event.quantity_added}
                  </span>
                </div>
              ))}
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}

function PartnerRow({
  partner,
  latestStatusLog,
}: {
  partner: Partner;
  latestStatusLog?: PartnerStatusLog;
}) {
  const [status, setStatus] = useState(partner.status);
  const [reasonNote, setReasonNote] = useState(
    partner.status === "suspended" ? (latestStatusLog?.reason ?? null) : null,
  );
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [reasonInput, setReasonInput] = useState("");
  const [pending, startTransition] = useTransition();
  const [supervisor, setSupervisorState] = useState(partner.is_supervisor);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteName, setDeleteName] = useState("");
  const [deleted, setDeleted] = useState(false);

  const waNumber = partner.phone ?? partner.store_whatsapp ?? null;

  function toggleSupervisor() {
    const next = !supervisor;
    startTransition(async () => {
      const result = await setSupervisor(partner.id, next);
      if (result.ok) {
        setSupervisorState(next);
        toast.success(
          next
            ? `${partner.business_name} can now approve stock changes`
            : `${partner.business_name} is no longer a supervisor`,
        );
      } else {
        toast.error(result.error);
      }
    });
  }

  function apply(next: PartnerStatus, reason?: string) {
    startTransition(async () => {
      const result = await setPartnerStatus(partner.id, next, reason);
      if (result.ok) {
        setStatus(next);
        setReasonNote(next === "suspended" ? reason || null : null);
        toast.success(`${partner.business_name} is now ${next}`);
        setConfirmSuspend(false);
        setReasonInput("");
      } else {
        toast.error(result.error);
      }
    });
  }

  function remove() {
    startTransition(async () => {
      const result = await deleteMerchantAccount(partner.id, deleteName);
      if (result.ok) {
        toast.success(`${partner.business_name} was deleted`);
        setConfirmDelete(false);
        setDeleted(true);
      } else {
        toast.error(result.error);
      }
    });
  }

  if (deleted) return null;

  return (
    <tr className="bg-card">
      <td className="px-4 py-3">
        <button
          type="button"
          onClick={() => setShowDetails(true)}
          className="group text-left"
        >
          <div className="font-medium text-navy group-hover:text-teal group-hover:underline">
            {partner.business_name}
          </div>
          <div className="text-xs text-mist">{partner.email}</div>
        </button>
      </td>
      <td className="px-4 py-3 text-graphite">
        {ROLE_LABEL[partner.role]}
        {partner.is_admin ? (
          <span className="ml-2 inline-flex items-center rounded-full bg-navy px-2 py-0.5 text-[10px] font-bold uppercase text-white">
            Admin
          </span>
        ) : null}
        {partner.role === "merchant" ? (
          <span
            className={
              partner.plan_type === "enterprise"
                ? "ml-2 inline-flex items-center rounded-full bg-gold px-2 py-0.5 text-[10px] font-bold uppercase text-navy"
                : "ml-2 inline-flex items-center rounded-full bg-stone px-2 py-0.5 text-[10px] font-bold uppercase text-graphite"
            }
          >
            {partner.plan_type === "enterprise" ? "Enterprise" : "Standard"}
          </span>
        ) : null}
        {partner.role === "fulfillment_center" && !partner.is_admin ? (
          <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-graphite">
            <input
              type="checkbox"
              checked={supervisor}
              disabled={pending}
              onChange={toggleSupervisor}
              className="size-3.5 accent-[#2e8b9a]"
            />
            Supervisor (approves stock changes)
          </label>
        ) : null}
      </td>
      <td className="px-4 py-3">
        <span
          className={cn(
            "inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-bold tracking-wide uppercase",
            STATUS_COLOR[status],
          )}
        >
          {status}
        </span>
        {status === "suspended" && reasonNote ? (
          <div className="mt-1 max-w-[220px] text-[11px] text-mist italic">
            &ldquo;{reasonNote}&rdquo;
          </div>
        ) : null}
      </td>
      <td className="px-4 py-3 text-graphite">{formatDate(partner.created_at)}</td>
      <td className="px-4 py-3">
        <div className="flex justify-end gap-2">
          {waNumber ? (
            <a
              href={whatsappLink(
                waNumber,
                `Hi ${partner.contact_name || partner.business_name}, this is the BNP Fulfillment team.`,
              )}
              target="_blank"
              rel="noopener noreferrer"
              title={`Message ${partner.business_name} on WhatsApp`}
              className="inline-flex items-center gap-1.5 rounded-md border border-success/40 bg-success/10 px-2.5 py-1.5 text-xs font-semibold text-success transition-colors hover:bg-success/20"
            >
              <MessageCircle className="size-3.5" />
              WhatsApp
            </a>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => setShowDetails(true)}>
            View
          </Button>
          {status === "pending" ? (
            <Button size="sm" disabled={pending} onClick={() => apply("active")}>
              Approve
            </Button>
          ) : null}
          {status === "active" ? (
            <Button
              size="sm"
              variant="destructive"
              disabled={pending}
              onClick={() => setConfirmSuspend(true)}
            >
              Suspend
            </Button>
          ) : null}
          {status === "suspended" ? (
            <Button size="sm" disabled={pending} onClick={() => apply("active")}>
              Reactivate
            </Button>
          ) : null}
          {partner.role === "merchant" && !partner.is_admin ? (
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => setConfirmDelete(true)}
              className="text-destructive"
              title="Delete an invalid account (fake or duplicate signup)"
            >
              Delete
            </Button>
          ) : null}
        </div>
      </td>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete {partner.business_name}?</DialogTitle>
          </DialogHeader>
          <p className="mb-2 text-sm text-graphite">
            For invalid accounts only, such as a fake or duplicate signup. This permanently removes the account and its
            login, and can&apos;t be undone. Accounts with orders, stock, invoices or wallet money can&apos;t be deleted;
            suspend those instead.
          </p>
          <label className="text-xs font-semibold text-graphite">
            Type <span className="font-mono text-navy">{partner.business_name}</span> to confirm
          </label>
          <input
            value={deleteName}
            onChange={(e) => setDeleteName(e.target.value)}
            className="mt-1 h-9 w-full rounded-md border border-stone bg-white px-2.5 text-sm text-navy outline-none focus-visible:border-teal focus-visible:ring-2 focus-visible:ring-teal/25"
          />
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={pending || deleteName.trim().toLowerCase() !== partner.business_name.trim().toLowerCase()}
              onClick={remove}
            >
              Delete permanently
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmSuspend} onOpenChange={setConfirmSuspend}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Suspend {partner.business_name}?</DialogTitle>
          </DialogHeader>
          <p className="mb-2 text-sm text-graphite">
            This blocks their dashboard access. Say why, so there&apos;s a record of it.
          </p>
          <textarea
            value={reasonInput}
            onChange={(e) => setReasonInput(e.target.value)}
            rows={3}
            required
            placeholder="Reason for suspension"
            className="w-full rounded-md border border-stone bg-white p-2.5 text-sm text-navy outline-none focus-visible:border-teal focus-visible:ring-2 focus-visible:ring-teal/25"
          />
          <div className="mt-3 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConfirmSuspend(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={pending || !reasonInput.trim()}
              onClick={() => apply("suspended", reasonInput.trim())}
            >
              Suspend
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <PartnerDetailsDialog
        partner={partner}
        status={status}
        reasonNote={reasonNote}
        open={showDetails}
        onOpenChange={setShowDetails}
      />
    </tr>
  );
}

function PartnerDetailsDialog({
  partner,
  status,
  reasonNote,
  open,
  onOpenChange,
}: {
  partner: Partner;
  status: PartnerStatus;
  reasonNote: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const waNumber = partner.phone ?? partner.store_whatsapp ?? null;
  const defaultMessage = `Hi ${partner.contact_name || partner.business_name}, this is the BNP Fulfillment team.`;
  const [message, setMessage] = useState(defaultMessage);

  const isMerchant = partner.role === "merchant";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{partner.business_name}</DialogTitle>
        </DialogHeader>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-bold tracking-wide uppercase",
              STATUS_COLOR[status],
            )}
          >
            {status}
          </span>
          <span className="inline-flex items-center rounded-full bg-stone px-2.5 py-0.5 text-[10px] font-bold uppercase text-graphite">
            {accountType(partner)}
          </span>
          {partner.is_admin ? (
            <span className="inline-flex items-center rounded-full bg-navy px-2.5 py-0.5 text-[10px] font-bold uppercase text-white">
              Admin
            </span>
          ) : null}
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
          <Field label="Contact" value={partner.contact_name} />
          <Field label="Role" value={ROLE_LABEL[partner.role]} />
          <Field label="Email" value={partner.email} />
          <Field label="Phone" value={partner.phone ?? "—"} />
          <Field label="Merchant code" value={partner.code} />
          <Field label="Category" value={partner.category ?? "—"} />
          <Field label="Joined" value={formatDate(partner.created_at)} />
          <Field
            label="Plan changed"
            value={partner.plan_changed_at ? formatDate(partner.plan_changed_at) : "—"}
          />
          {isMerchant ? (
            <>
              <Field
                label="Storage"
                value={`${partner.storage_crates} crate(s), ${partner.storage_pallets} pallet(s)`}
              />
              <Field label="Billable space" value={`${partner.storage_sqm} m²`} />
              <Field label="Wallet balance" value={naira(partner.wallet_balance)} />
              <Field
                label="Account manager"
                value={partner.account_manager ?? "—"}
              />
              <Field
                label="Store WhatsApp"
                value={partner.store_whatsapp ?? "—"}
              />
              <Field
                label="Marketplace"
                value={partner.marketplace_enabled ? "On" : "Off"}
              />
            </>
          ) : null}
        </dl>

        {status === "suspended" && reasonNote ? (
          <div className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs text-graphite">
            <span className="font-semibold text-destructive">Suspension reason: </span>
            <span className="italic">&ldquo;{reasonNote}&rdquo;</span>
          </div>
        ) : null}

        <div className="mt-5 border-t border-stone pt-4">
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-navy">
            <MessageCircle className="size-4" /> Message on WhatsApp
          </h3>
          {waNumber ? (
            <>
              <p className="mb-2 text-xs text-mist">
                Sending to {waNumber}. This opens WhatsApp with the message ready to send.
              </p>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={3}
                placeholder="Type your message…"
                className="w-full rounded-md border border-stone bg-white p-2.5 text-sm text-navy outline-none focus-visible:border-teal focus-visible:ring-2 focus-visible:ring-teal/25"
              />
              <div className="mt-3 flex justify-end">
                <a
                  href={whatsappLink(waNumber, message)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md bg-success px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-success/90"
                >
                  <MessageCircle className="size-4" />
                  Open in WhatsApp
                  <ExternalLink className="size-3.5" />
                </a>
              </div>
            </>
          ) : (
            <p className="text-xs text-mist">
              No phone or WhatsApp number on file for this partner.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-mist">
        {label}
      </dt>
      <dd className="mt-0.5 break-words text-navy">{value}</dd>
    </div>
  );
}
