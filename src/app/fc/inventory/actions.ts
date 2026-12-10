"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getAuthedFulfillmentCenter } from "@/lib/data/fulfillment-center";
import type { ActionResult } from "@/lib/schemas/product";

/**
 * Admin-only: delete a product from any merchant's inventory. The DB function
 * enforces is_admin() and refuses when the product still holds units; this
 * action just checks the session up front for a cleaner message.
 */
export async function deleteNetworkProduct(productId: string): Promise<ActionResult> {
  const auth = await getAuthedFulfillmentCenter();
  if (!auth?.fc) return { ok: false, error: "Your session expired, sign in again." };
  if (!auth.fc.is_admin) return { ok: false, error: "Only an admin can delete inventory." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_delete_product", { p_product: productId });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/fc/inventory");
  return { ok: true };
}
