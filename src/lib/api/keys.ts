import "server-only";
import crypto from "node:crypto";

// Shape and hashing of public API keys. Keep this in step with
// scripts/mint-api-key.mjs, which must produce the identical hash so a minted
// key authenticates.

export type ApiEnvironment = "test" | "live";

/** All scopes the v1 API understands. Keys are granted a subset. */
export const API_SCOPES = ["shipping:quote", "orders:read", "orders:write"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

/**
 * A fresh key: the plaintext to show the issuer once, plus the prefix and hash
 * to store. Format: `bnp_{env}_{40 base64url chars}`. The prefix kept for
 * display is everything up to and including the first 6 chars of the secret.
 */
export function generateApiKey(environment: ApiEnvironment): {
  key: string;
  prefix: string;
  hash: string;
} {
  const secret = crypto.randomBytes(30).toString("base64url"); // 40 chars
  const key = `bnp_${environment}_${secret}`;
  const prefix = `bnp_${environment}_${secret.slice(0, 6)}`;
  return { key, prefix, hash: hashApiKey(key) };
}

/** SHA-256 (hex) of the full key string. This is what we store and look up. */
export function hashApiKey(key: string): string {
  return crypto.createHash("sha256").update(key).digest("hex");
}

/** A string is shaped like one of our keys (cheap check before hashing). */
export function looksLikeApiKey(value: string): boolean {
  return /^bnp_(test|live)_[A-Za-z0-9_-]{10,}$/.test(value);
}
