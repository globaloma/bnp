"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { emailClaimDecided } from "@/lib/claim-email";

// Admins decide merchants' claims (migration 0054). decide_claim checks the
// caller is an admin, so a merchant can't approve their own claim.

type Result = { ok: true; message: string } | { ok: false; error: string };

const input = z.object({
  id: z.string().uuid(),
  status: z.enum(["Approved", "Rejected", "Resolved"]),
  note: z.string().trim().max(500),
});

export async function decideClaim(id: string, status: string, note: string): Promise<Result> {
  const parsed = input.safeParse({ id, status, note });
  if (!parsed.success) return { ok: false, error: "Choose a decision." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("decide_claim", {
    p_claim: parsed.data.id,
    p_status: parsed.data.status,
    p_note: parsed.data.note,
  });
  if (error) return { ok: false, error: error.message };
  after(() => emailClaimDecided(parsed.data.id));
  revalidatePath("/admin/claims");
  revalidatePath("/dashboard/returns");
  return { ok: true, message: `Claim ${parsed.data.status.toLowerCase()}. The merchant has been emailed.` };
}
