import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashApiKey, looksLikeApiKey, type ApiEnvironment, type ApiScope } from "@/lib/api/keys";

// Authenticates an /api/v1 request from its Authorization header and resolves
// the merchant it acts as. Call this at the top of every v1 route handler.

export type ApiAuth = {
  keyId: string;
  partnerId: string;
  environment: ApiEnvironment;
  scopes: string[];
};

export type ApiAuthResult =
  | { ok: true; auth: ApiAuth }
  | { ok: false; status: number; code: string; message: string };

/** Pulls the bearer token out of `Authorization: Bearer <key>`. */
function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

export async function authenticateApiKey(req: Request): Promise<ApiAuthResult> {
  const token = bearerToken(req);
  if (!token) {
    return {
      ok: false,
      status: 401,
      code: "missing_authorization",
      message: "Provide your API key as `Authorization: Bearer <key>`.",
    };
  }
  if (!looksLikeApiKey(token)) {
    return { ok: false, status: 401, code: "invalid_api_key", message: "The API key is malformed." };
  }

  const admin = createAdminClient();
  const { data: row, error } = await admin
    .from("api_keys")
    .select("id, partner_id, environment, scopes, active, revoked_at")
    .eq("key_hash", hashApiKey(token))
    .maybeSingle();

  if (error) {
    console.error("[api/auth] key lookup failed:", error.message);
    return { ok: false, status: 503, code: "auth_unavailable", message: "Authentication is temporarily unavailable." };
  }
  if (!row || !row.active || row.revoked_at) {
    return { ok: false, status: 401, code: "invalid_api_key", message: "The API key is invalid or has been revoked." };
  }

  // The merchant must still be an active account.
  const { data: partner } = await admin
    .from("partners")
    .select("status")
    .eq("id", row.partner_id)
    .maybeSingle();
  if (!partner || partner.status !== "active") {
    return { ok: false, status: 403, code: "account_inactive", message: "This account is not active." };
  }

  // Best-effort "last used" stamp; never block the request on it.
  admin
    .from("api_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", row.id)
    .then(({ error: e }) => {
      if (e) console.error("[api/auth] last_used update failed:", e.message);
    });

  return {
    ok: true,
    auth: {
      keyId: row.id as string,
      partnerId: row.partner_id as string,
      environment: row.environment as ApiEnvironment,
      scopes: (row.scopes as string[]) ?? [],
    },
  };
}

/** True when the authenticated key carries the required scope. */
export function hasScope(auth: ApiAuth, scope: ApiScope): boolean {
  return auth.scopes.includes(scope);
}
