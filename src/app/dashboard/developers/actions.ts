"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { API_SCOPES, generateApiKey, type ApiEnvironment } from "@/lib/api/keys";

// Self-serve API keys for merchants. The api_keys table has RLS on with no
// policies (service-role only), so every action here first resolves the
// signed-in merchant through the normal session client, then uses the admin
// client scoped to that merchant's id. Server actions skip the dashboard
// layout's gates, so the role/status checks are repeated here.

/** Most unrevoked keys one merchant may hold at once. */
const MAX_ACTIVE_KEYS = 10;

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function activeMerchantId(): Promise<{ id: string } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Your session expired, sign in again." };

  const { data: partner } = await supabase
    .from("partners")
    .select("id, role, status")
    .eq("id", user.id)
    .maybeSingle();
  if (!partner || partner.role !== "merchant") return { error: "API keys are only available to merchant accounts." };
  if (partner.status !== "active") return { error: "Your account must be active to manage API keys." };
  return { id: partner.id as string };
}

export async function createApiKey(input: {
  name: string;
  environment: ApiEnvironment;
}): Promise<Result<{ key: string }>> {
  const me = await activeMerchantId();
  if ("error" in me) return { ok: false, error: me.error };

  const name = input.name.trim().slice(0, 60);
  if (!name) return { ok: false, error: "Give the key a name, for example the app that will use it." };
  if (input.environment !== "test" && input.environment !== "live") {
    return { ok: false, error: "Choose test or live." };
  }

  const admin = createAdminClient();
  const { count, error: countError } = await admin
    .from("api_keys")
    .select("id", { count: "exact", head: true })
    .eq("partner_id", me.id)
    .is("revoked_at", null);
  if (countError) return { ok: false, error: "Could not create the key. Please try again." };
  if ((count ?? 0) >= MAX_ACTIVE_KEYS) {
    return { ok: false, error: `You can have up to ${MAX_ACTIVE_KEYS} keys. Revoke one you no longer use first.` };
  }

  const { key, prefix, hash } = generateApiKey(input.environment);
  const { error } = await admin.from("api_keys").insert({
    partner_id: me.id,
    name,
    environment: input.environment,
    key_prefix: prefix,
    key_hash: hash,
    scopes: [...API_SCOPES],
  });
  if (error) {
    console.error("[developers] create key failed:", error.message);
    return { ok: false, error: "Could not create the key. Please try again." };
  }

  revalidatePath("/dashboard/developers");
  return { ok: true, key };
}

export async function revokeApiKey(id: string): Promise<Result> {
  const me = await activeMerchantId();
  if ("error" in me) return { ok: false, error: me.error };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("api_keys")
    .update({ active: false, revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("partner_id", me.id) // only ever the caller's own keys
    .is("revoked_at", null)
    .select("id");
  if (error) return { ok: false, error: "Could not revoke the key. Please try again." };
  if (!data?.length) return { ok: false, error: "That key was not found or is already revoked." };

  revalidatePath("/dashboard/developers");
  return { ok: true };
}
