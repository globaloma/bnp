import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { naira, formatDate } from "@/lib/format";
import { orderJourney } from "@/lib/order-journey";
import { methodLabel } from "@/lib/delivery-methods";
import type { Order } from "@/types/db";
import type { OrderWithMerchant } from "@/lib/data/fulfillment-center";
import { FulfilmentTag, JourneyBadge, JourneyTracker } from "@/components/dashboard/order-journey";
import { ReviewActions } from "./review-actions";

export const metadata: Metadata = { title: "Review order" };

// Where the Accept / Decline buttons in the new-order email land. Signs the
// warehouse user in first if needed, then shows the order with the action
// ready to confirm. Nothing happens from opening the link alone: mail
// scanners open links too.
export default async function OrderReviewPage({ params, searchParams }: PageProps<"/order-review/[partnerId]/[ref]">) {
  const { partnerId, ref: rawRef } = await params;
  const { action } = await searchParams;
  const ref = decodeURIComponent(rawRef);
  const here = `/order-review/${partnerId}/${encodeURIComponent(ref)}${action ? `?action=${action}` : ""}`;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(here)}`);

  const { data: me } = await supabase.from("partners").select("role, is_admin").eq("id", user.id).maybeSingle();
  if (!me || (me.role !== "fulfillment_center" && !me.is_admin)) redirect("/dashboard");

  const [{ data: rows }, { data: merchant }] = await Promise.all([
    supabase.from("orders").select("*").eq("partner_id", partnerId).eq("order_ref", ref).order("created_at"),
    supabase.from("partners").select("business_name, code").eq("id", partnerId).maybeSingle(),
  ]);

  const lines = ((rows ?? []) as Order[]).map((l) => ({
    ...l,
    merchant_name: merchant?.business_name ?? "Merchant",
    merchant_code: merchant?.code ?? "",
  })) as OrderWithMerchant[];

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-5 px-4 py-10">
      <Link href="/fc/orders" className="text-xs font-semibold text-teal-700 hover:underline">
        ← All orders
      </Link>
      {lines.length === 0 ? (
        <div className="rounded-lg border border-stone bg-card p-6 text-sm text-graphite">
          This order wasn&apos;t found. It may have been deleted.
        </div>
      ) : (
        <ReviewBody lines={lines} startDeclining={action === "decline"} />
      )}
    </main>
  );
}

function ReviewBody({ lines, startDeclining }: { lines: OrderWithMerchant[]; startDeclining: boolean }) {
  const first = lines[0];
  const journey = orderJourney(lines);
  const live = lines.filter((l) => l.status !== "Cancelled");
  const total = live.reduce((s, l) => s + Number(l.total), 0);
  const how =
    journey.fulfilment === "pickup"
      ? first.delivery_method === "own_rider"
        ? "Merchant's rider collects from the warehouse"
        : "Customer collects from the warehouse"
      : `${methodLabel(first.delivery_method)}${first.delivery_zone ? `, ${first.delivery_zone}` : ""}`;

  return (
    <div className="rounded-xl border border-stone bg-card p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="font-mono text-xs font-semibold text-teal">
            {first.order_ref} · {formatDate(first.placed_at)}
          </div>
          <h1 className="mt-1 text-xl font-semibold text-navy">{first.customer_name}</h1>
          <p className="text-sm text-graphite">
            {first.merchant_name} · {first.location} · {how}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <FulfilmentTag journey={journey} />
          <JourneyBadge journey={journey} />
        </div>
      </div>

      <JourneyTracker journey={journey} className="mt-5" />

      <ul className="mt-5 divide-y divide-stone rounded-md border border-stone text-sm">
        {lines.map((l) => (
          <li key={l.id} className="flex justify-between gap-3 px-3 py-2">
            <span className="text-navy">
              {l.product_name} × {l.quantity}
            </span>
            <span className="text-graphite">{naira(Number(l.total))}</span>
          </li>
        ))}
        <li className="flex justify-between px-3 py-2 font-semibold text-navy">
          <span>Total</span>
          <span>{naira(total)}</span>
        </li>
      </ul>
      {first.delivery_address && journey.fulfilment === "delivery" ? (
        <p className="mt-3 text-sm text-graphite">
          <span className="font-semibold text-navy">Deliver to:</span> {first.delivery_address}
        </p>
      ) : null}

      <ReviewActions lines={lines} journey={journey} startDeclining={startDeclining} />
    </div>
  );
}
