import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { Order, Partner, Product, StockEvent } from "@/types/db";

export type OrderWithMerchant = Order & { merchant_name: string; merchant_code: string };
export type ProductWithMerchant = Product & { merchant_name: string };
export type StockEventWithMerchant = StockEvent & { merchant_name: string };

export async function getAuthedFulfillmentCenter(): Promise<{
  userId: string;
  fc: Partner | null;
} | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: partner } = await supabase
    .from("partners")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  return { userId: user.id, fc: partner as Partner | null };
}

type MerchantJoin = { business_name: string; code?: string } | null;

export async function getFcNetworkData() {
  const supabase = await createClient();

  const [products, orders] = await Promise.all([
    supabase
      .from("products")
      .select("*, merchant:partners(business_name)")
      .order("created_at", { ascending: false }),
    supabase
      .from("orders")
      // orders has two links to partners (partner_id and created_by, 0032), so
      // the embed must name the merchant one or PostgREST refuses the query.
      .select("*, merchant:partners!orders_partner_id_fkey(business_name, code)")
      .order("placed_at", { ascending: false }),
  ]);
  // A failed query would otherwise just look like "no orders" on every page.
  if (products.error) console.error("[fc] products query failed:", products.error.message);
  if (orders.error) console.error("[fc] orders query failed:", orders.error.message);

  return {
    products: (products.data ?? []).map((row) => {
      const { merchant, ...rest } = row as Product & { merchant: MerchantJoin };
      return { ...rest, merchant_name: merchant?.business_name ?? "Unknown merchant" };
    }) as ProductWithMerchant[],
    orders: (orders.data ?? []).map((row) => {
      const { merchant, ...rest } = row as Order & { merchant: MerchantJoin };
      return {
        ...rest,
        merchant_name: merchant?.business_name ?? "Unknown merchant",
        merchant_code: merchant?.code ?? "",
      };
    }) as OrderWithMerchant[],
  };
}

export async function getFcRestockEvents(): Promise<StockEventWithMerchant[]> {
  const supabase = await createClient();

  const { data } = await supabase
    .from("stock_events")
    .select("*, merchant:partners(business_name)")
    .order("created_at", { ascending: false })
    .limit(20);

  return (data ?? []).map((row) => {
    const { merchant, ...rest } = row as StockEvent & { merchant: MerchantJoin };
    return { ...rest, merchant_name: merchant?.business_name ?? "Unknown merchant" };
  });
}
