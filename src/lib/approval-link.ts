import "server-only";
import crypto from "node:crypto";

// Signed, expiring token for the one-click "Approve" link in the pending-
// approval email. The link carries the partner id plus this token; only a
// token that still verifies (right partner, not tampered, not older than
// MAX_AGE) can approve the account, so forwarding or guessing the URL can't.

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function secret(): string {
  // Same basis as the form guard: a dedicated secret if set, else the
  // service-role key, which is already a server-only secret.
  const base = process.env.FORM_TOKEN_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  return crypto.createHash("sha256").update(`bnp-approval:${base}`).digest("hex");
}

function sign(value: string): string {
  return crypto.createHmac("sha256", secret()).update(value).digest("base64url");
}

export function signApprovalToken(partnerId: string): string {
  const issuedAt = Date.now().toString();
  return `${issuedAt}.${sign(`approve:${partnerId}:${issuedAt}`)}`;
}

export function verifyApprovalToken(partnerId: string, token: string | null | undefined): boolean {
  if (typeof token !== "string") return false;
  const [issuedAt, signature] = token.split(".");
  if (!issuedAt || !signature) return false;

  const expected = Buffer.from(sign(`approve:${partnerId}:${issuedAt}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    return false;
  }

  const age = Date.now() - Number(issuedAt);
  return Number.isFinite(age) && age >= 0 && age <= MAX_AGE_MS;
}
