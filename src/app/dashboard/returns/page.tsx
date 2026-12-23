import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthedPartner, getDashboardData } from "@/lib/data/partner";
import { PageHeader } from "@/components/dashboard/ui";
import { ReturnsClient } from "./returns-client";

export const metadata: Metadata = { title: "Returns & claims" };

/** The start of the last 30 days, for the return rate. */
function thirtyDaysAgo(): number {
  return Date.now() - 30 * 24 * 60 * 60 * 1000;
}

export default async function ReturnsPage() {
  const auth = await getAuthedPartner();
  if (!auth?.partner) redirect("/login");

  const { returns, orders } = await getDashboardData(auth.partner.id);

  return (
    <div>
      <PageHeader
        title="Returns & claims"
        description="Returned and damaged orders, and claims BNP reviews for you."
      />
      <ReturnsClient returns={returns} orders={orders} since={thirtyDaysAgo()} />
    </div>
  );
}
