import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, XCircle } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyApprovalToken } from "@/lib/approval-link";
import { approvePartner } from "./actions";

export const metadata: Metadata = {
  title: "Approve partner",
  robots: { index: false, follow: false },
};

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-stone p-6">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow-[0_20px_60px_-20px_rgba(15,42,68,0.5)]">
        {children}
      </div>
    </main>
  );
}

export default async function ApprovePage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const sp = await searchParams;

  if (one(sp.done) === "1") {
    return (
      <Shell>
        <CheckCircle2 className="mx-auto size-12 text-success" />
        <h1 className="mt-4 text-xl font-semibold text-navy">Partner approved</h1>
        <p className="mt-2 text-sm text-graphite">
          Their account is now active and we&apos;ve emailed them a welcome with next steps.
        </p>
        <Link
          href="/admin/partners"
          className="mt-6 inline-block text-sm font-semibold text-teal hover:text-teal-700"
        >
          Open the admin console
        </Link>
      </Shell>
    );
  }

  const pid = one(sp.pid);
  const token = one(sp.t);
  const valid = pid && verifyApprovalToken(pid, token);

  if (!valid || sp.error) {
    return (
      <Shell>
        <XCircle className="mx-auto size-12 text-destructive" />
        <h1 className="mt-4 text-xl font-semibold text-navy">This link isn&apos;t valid</h1>
        <p className="mt-2 text-sm text-graphite">
          It may have expired or already been used. Approve the account from the admin console
          instead.
        </p>
        <Link
          href="/admin/partners"
          className="mt-6 inline-block text-sm font-semibold text-teal hover:text-teal-700"
        >
          Open the admin console
        </Link>
      </Shell>
    );
  }

  const admin = createAdminClient();
  const { data: partner } = await admin
    .from("partners")
    .select("business_name, contact_name, email, status, role, plan_type")
    .eq("id", pid)
    .maybeSingle();

  if (!partner) {
    return (
      <Shell>
        <XCircle className="mx-auto size-12 text-destructive" />
        <h1 className="mt-4 text-xl font-semibold text-navy">Account not found</h1>
        <p className="mt-2 text-sm text-graphite">This partner no longer exists.</p>
      </Shell>
    );
  }

  if (partner.status !== "pending") {
    return (
      <Shell>
        <CheckCircle2 className="mx-auto size-12 text-success" />
        <h1 className="mt-4 text-xl font-semibold text-navy">Already handled</h1>
        <p className="mt-2 text-sm text-graphite">
          {partner.business_name} is already <strong>{partner.status}</strong> — nothing to do.
        </p>
        <Link
          href="/admin/partners"
          className="mt-6 inline-block text-sm font-semibold text-teal hover:text-teal-700"
        >
          Open the admin console
        </Link>
      </Shell>
    );
  }

  const kind = partner.role === "fulfillment_center" ? "fulfillment center" : "merchant";

  return (
    <Shell>
      <h1 className="text-xl font-semibold text-navy">Approve this {kind}?</h1>
      <div className="mt-4 rounded-lg border border-stone bg-cream/50 p-4 text-left text-sm">
        <p className="font-semibold text-navy">{partner.business_name}</p>
        {partner.contact_name ? <p className="text-graphite">{partner.contact_name}</p> : null}
        {partner.email ? <p className="text-graphite">{partner.email}</p> : null}
        {partner.role === "merchant" && partner.plan_type ? (
          <p className="mt-1 text-xs font-medium uppercase tracking-wide text-teal-700">
            {partner.plan_type} plan
          </p>
        ) : null}
      </div>
      <p className="mt-4 text-sm text-graphite">
        Approving gives them access to their dashboard and sends a welcome email.
      </p>
      <form action={approvePartner} className="mt-6">
        <input type="hidden" name="pid" value={pid} />
        <input type="hidden" name="t" value={token} />
        <button
          type="submit"
          className="w-full rounded-lg bg-gold px-5 py-3 text-sm font-bold text-navy transition-colors hover:bg-gold-300"
        >
          Approve {partner.business_name}
        </button>
      </form>
      <Link
        href="/admin/partners"
        className="mt-4 inline-block text-xs font-semibold text-graphite hover:text-navy"
      >
        Review in the admin console instead
      </Link>
    </Shell>
  );
}
