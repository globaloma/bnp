"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { emailClaimFiled } from "@/lib/claim-email";
import { returnSchema, type ActionResult } from "@/lib/schemas/return";

// Merchants file claims here; BNP's admins decide them (/admin/claims,
// migration 0054). A claim can only be about an order that left the
// warehouse.

const LEFT = ["Dispatched", "Delivered", "Returned", "Damaged"];

export async function fileReturn(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Your session expired, sign in again." };

  const parsed = returnSchema.safeParse({
    orderRef: formData.get("orderRef"),
    kind: formData.get("kind"),
    reason: formData.get("reason"),
    imageUrl: formData.get("imageUrl") || undefined,
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: "Check the highlighted fields.",
      fieldErrors: parsed.error.flatten().fieldErrors as Record<string, string[]>,
    };
  }

  const d = parsed.data;

  const { data: lines } = await supabase
    .from("orders")
    .select("id, order_ref, product_name, status")
    .eq("partner_id", user.id)
    .eq("order_ref", d.orderRef);

  if (!lines?.length) return { ok: false, error: "That order could not be found." };
  if (!lines.some((l) => LEFT.includes(l.status))) {
    return { ok: false, error: "You can only claim on an order that has left the warehouse." };
  }

  const { count } = await supabase
    .from("returns")
    .select("id", { count: "exact", head: true })
    .eq("partner_id", user.id);

  const returnRef = `CLM-${String((count ?? 0) + 1).padStart(3, "0")}`;

  const { data: claim, error } = await supabase
    .from("returns")
    .insert({
      partner_id: user.id,
      return_ref: returnRef,
      order_id: lines[0].id,
      order_ref: lines[0].order_ref,
      product_name: lines.map((l) => l.product_name).join(", ").slice(0, 300),
      reason: d.reason,
      kind: d.kind,
      image_url: d.imageUrl || null,
    })
    .select("id")
    .single();

  if (error) {
    return { ok: false, error: error.code === "23505" ? "Please try again." : error.message };
  }

  after(() => emailClaimFiled(claim.id));
  revalidatePath("/dashboard/returns");
  revalidatePath("/admin/claims");
  return { ok: true };
}
