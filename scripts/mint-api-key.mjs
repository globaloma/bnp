#!/usr/bin/env node
// Mint a public API key for a merchant (partners row), for the /api/v1 endpoints.
//
// Uses the service-role admin client, so it bypasses RLS and needs no session.
// The full key is printed ONCE here and never stored in plaintext: only its
// SHA-256 hash and a short display prefix go into the api_keys table. If it is
// lost, revoke it and mint a new one.
//
// Usage:
//   PARTNER_EMAIL=dev@cymcorp.com node scripts/mint-api-key.mjs
//   PARTNER_EMAIL=dev@cymcorp.com API_ENV=test API_NAME="Cymcorp sandbox" \
//     node scripts/mint-api-key.mjs
//
// Requires in the environment (or a local .env.local / .env):
//   NEXT_PUBLIC_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY   <- the secret service role key, NOT the anon key
//
// Options (env vars):
//   PARTNER_EMAIL   merchant's account email   (or use PARTNER_ID)
//   PARTNER_ID      merchant's partner id (uuid)
//   API_ENV         test | live                (default: test)
//   API_NAME        a label for the key        (default: "<env> key")
//   API_SCOPES      comma-separated scopes      (default: all v1 scopes)
//
// Keep the key format + hashing in step with src/lib/api/keys.ts.

import { readFileSync } from "node:fs";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

// --- tiny .env loader (no dependency); real env always wins ------------------
for (const file of [".env.local", ".env"]) {
  try {
    for (const line of readFileSync(new URL(`../${file}`, import.meta.url), "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (!m) continue;
      const key = m[1];
      const val = m[2].trim().replace(/^["']|["']$/g, "");
      if (process.env[key] === undefined) process.env[key] = val;
    }
  } catch {
    /* file not present — fine */
  }
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error(
    "\nMissing config. Set these before running:\n" +
      "  NEXT_PUBLIC_SUPABASE_URL=...\n" +
      "  SUPABASE_SERVICE_ROLE_KEY=...   (the secret service role key)\n\n" +
      "Either export them, put them in .env.local, or prefix the command.\n",
  );
  process.exit(1);
}

const environment = (process.env.API_ENV || "test").toLowerCase().trim();
if (environment !== "test" && environment !== "live") {
  console.error(`API_ENV must be "test" or "live" (got "${environment}").`);
  process.exit(1);
}
const name = process.env.API_NAME || `${environment} key`;
const scopes = (process.env.API_SCOPES || "shipping:quote,orders:read,orders:write")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// --- resolve the partner -----------------------------------------------------
let partner;
if (process.env.PARTNER_ID) {
  const { data, error } = await supabase
    .from("partners")
    .select("id, business_name, email, status")
    .eq("id", process.env.PARTNER_ID.trim())
    .maybeSingle();
  if (error) throw error;
  partner = data;
} else if (process.env.PARTNER_EMAIL) {
  const { data, error } = await supabase
    .from("partners")
    .select("id, business_name, email, status")
    .ilike("email", process.env.PARTNER_EMAIL.trim())
    .maybeSingle();
  if (error) throw error;
  partner = data;
} else {
  console.error("Set PARTNER_EMAIL or PARTNER_ID to choose the merchant the key belongs to.");
  process.exit(1);
}

if (!partner) {
  console.error("No merchant found for that email/id. Check the account exists.");
  process.exit(1);
}
if (partner.status !== "active") {
  console.error(
    `Heads up: ${partner.business_name} is "${partner.status}", not active. ` +
      "The key will authenticate but requests are rejected until the account is active.",
  );
}

// --- generate + store --------------------------------------------------------
const secret = crypto.randomBytes(30).toString("base64url"); // 40 chars
const key = `bnp_${environment}_${secret}`;
const prefix = `bnp_${environment}_${secret.slice(0, 6)}`;
const hash = crypto.createHash("sha256").update(key).digest("hex");

const { data: inserted, error: insertError } = await supabase
  .from("api_keys")
  .insert({
    partner_id: partner.id,
    name,
    environment,
    key_prefix: prefix,
    key_hash: hash,
    scopes,
  })
  .select("id")
  .single();

if (insertError) {
  console.error("Could not create the key:", insertError.message);
  process.exit(1);
}

console.log(
  "\n  API key created\n" +
    "  ---------------\n" +
    `  Merchant : ${partner.business_name} <${partner.email}>\n` +
    `  Env      : ${environment}\n` +
    `  Name     : ${name}\n` +
    `  Scopes   : ${scopes.join(", ") || "(none)"}\n` +
    `  Key id   : ${inserted.id}\n\n` +
    "  Give this key to the integrator. It is shown ONCE and cannot be recovered:\n\n" +
    `      ${key}\n\n` +
    "  Send it over a secure channel, never by plain email.\n",
);
