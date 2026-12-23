import type { Metadata } from "next";
import { FileWarning } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/format";
import { CLAIM_KINDS, type ReturnClaim } from "@/types/db";
import { EmptyState, PageHeader, Panel, ReturnStatusBadge, StatCard } from "@/components/dashboard/ui";
import { ClaimDecision } from "./claim-decision";

export const metadata: Metadata = { title: "Claims" };

const kindLabel = (k: string) => CLAIM_KINDS.find((c) => c.value === k)?.label ?? "Claim";

type Row = ReturnClaim & { partner: { business_name: string } | null };

export default async function AdminClaimsPage() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("returns")
    .select("*, partner:partners!returns_partner_id_fkey(business_name)")
    .order("filed_at", { ascending: false })
    .limit(300);
  const claims = (data ?? []) as Row[];
  const open = claims.filter((c) => c.status === "Under Review");
  const decided = claims.filter((c) => c.status !== "Under Review");

  return (
    <div>
      <PageHeader
        title="Claims"
        description="Claims merchants file about orders after they left the warehouse. Approve, reject or mark resolved; the merchant is emailed your decision."
      />
      <div className="mb-5 flex flex-wrap gap-3">
        <StatCard label="To review" value={open.length} accent="gold" />
        <StatCard label="Approved" value={claims.filter((c) => c.status === "Approved").length} accent="success" />
        <StatCard label="Rejected" value={claims.filter((c) => c.status === "Rejected").length} accent="destructive" />
      </div>

      <h2 className="mb-2 text-sm font-semibold text-navy">To review</h2>
      {open.length === 0 ? (
        <EmptyState icon={<FileWarning className="size-8" />} title="No claims waiting" body="New claims from merchants show up here." />
      ) : (
        <div className="mb-6 flex flex-col gap-3">
          {open.map((c) => (
            <ClaimCard key={c.id} claim={c} />
          ))}
        </div>
      )}

      {decided.length > 0 ? (
        <>
          <h2 className="mt-6 mb-2 text-sm font-semibold text-navy">Decided</h2>
          <div className="flex flex-col gap-3">
            {decided.map((c) => (
              <ClaimCard key={c.id} claim={c} />
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

function ClaimCard({ claim: c }: { claim: Row }) {
  return (
    <Panel accent={c.status === "Under Review" ? "gold" : c.status === "Rejected" ? "destructive" : "success"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-mono text-xs font-semibold text-teal">
            {c.return_ref} · {c.order_ref} · {c.partner?.business_name ?? "Merchant"}
          </div>
          <div className="mt-0.5 text-sm font-semibold text-navy">{kindLabel(c.kind)}</div>
          {c.product_name ? <div className="text-xs text-graphite">{c.product_name}</div> : null}
          <p className="mt-1 max-w-xl text-xs text-graphite">{c.reason}</p>
          <div className="mt-1 text-[11px] text-mist">
            Filed {formatDate(c.filed_at)}
            {c.decided_at ? ` · decided ${formatDate(c.decided_at)}` : ""}
          </div>
          {c.decision_note ? (
            <p className="mt-2 rounded-md bg-stone/50 px-2.5 py-1.5 text-xs text-navy">
              <span className="font-semibold">Note:</span> {c.decision_note}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-2">
          <ReturnStatusBadge status={c.status} />
          {c.image_url ? (
            <a href={c.image_url} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={c.image_url} alt="Claim evidence" className="size-16 rounded-md border border-stone object-cover" />
            </a>
          ) : null}
        </div>
      </div>
      {c.status === "Under Review" ? <ClaimDecision id={c.id} /> : null}
    </Panel>
  );
}
