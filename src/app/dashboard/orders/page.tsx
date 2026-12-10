import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthedPartner, getDashboardData } from "@/lib/data/partner";
import {
  deliveredToday,
  isFulfillmentRestricted,
  ordersToday,
  restrictionMessage,
  pendingReview,
  revenueInFlight,
} from "@/lib/dashboard-metrics";
import { naira } from "@/lib/format";
import { PageHeader, StatCard } from "@/components/dashboard/ui";
import { createClient } from "@/lib/supabase/server";
import { loadDeliveryOptions } from "@/lib/delivery-pricing";
import type { DeliveryOptions } from "@/lib/delivery-methods";
import type { WarehouseLocation } from "@/types/db";
import { OrdersClient } from "./orders-client";

export const metadata: Metadata = { title: "Orders" };

export default async function OrdersPage() {
  const auth = await getAuthedPartner();
  if (!auth?.partner) redirect("/login");
  const { partner } = auth;

  const { orders, products } = await getDashboardData(partner.id);
  const restricted = isFulfillmentRestricted(partner);

  // Delivery choices for each warehouse the merchant keeps stock in.
  const supabase = await createClient();
  const hubs = [...new Set(products.map((p) => p.location))] as WarehouseLocation[];
  const deliveryOptions = Object.fromEntries(
    await Promise.all(hubs.map(async (hub) => [hub, await loadDeliveryOptions(supabase, hub, partner.id)] as const)),
  ) as Partial<Record<WarehouseLocation, DeliveryOptions>>;

  return (
    <div>
      <PageHeader title="Orders" description="Every order across all warehouses." />

      {restricted ? (
        <div className="mb-5 rounded-lg bg-destructive px-4 py-3 text-sm font-semibold text-white">
          {restrictionMessage(partner)}
        </div>
      ) : null}

      <div className="mb-5 flex flex-wrap gap-3">
        <StatCard label="Orders today" value={ordersToday(orders).length} accent="gold" />
        <StatCard
          label="Revenue in flight"
          value={naira(revenueInFlight(orders))}
          accent="teal"
        />
        <StatCard label="Delivered today" value={deliveredToday(orders).length} accent="success" />
        <StatCard
          label="Pending review"
          value={pendingReview(orders).length}
          sub="returned or damaged orders"
          accent="destructive"
        />
      </div>

      <OrdersClient
        orders={orders}
        products={products}
        restricted={restricted}
        chargesVat={partner.charges_vat}
        deliveryOptions={deliveryOptions}
        autoSummaryEmail={partner.monthly_summary_email}
      />
    </div>
  );
}
