# Public API v1 — handoff / context

_Last updated: 2026-12-23_

This note is the context to pick up the **Public API (v1)** work on another
machine. It is written for whoever (human or Claude) continues the build.

## What this is

A per-merchant **public API** so a merchant's own systems — or an integration
partner building on their behalf — can call BNP Fulfillment programmatically.
The first external consumer is **Cymcorp** (integration partner).

A key belongs to **one partner** (merchant) and every request **acts as that
merchant**, so pricing, scoping and (later) billing all follow the account the
key was issued to.

## Current state — Phase 1 is BUILT, not yet live

Phase 1 = authentication + the first (read-only) endpoint. The code is written
and self-consistent, but:

- ⚠️ **Migration `0047_api_keys.sql` has NOT been applied** to any database yet.
  Nothing works until it is run. Apply it before testing (see below).
- No key has been minted yet.
- Not deployed / not exercised end-to-end.

### Files (all new in this work)

| Path | What it is |
|------|------------|
| `supabase/migrations/0047_api_keys.sql` | `api_keys` table. RLS **on with no policies** → service-role access only. Stores only the SHA-256 **hash** + a non-secret display prefix, never the key. |
| `src/lib/api/keys.ts` | Key shape, `generateApiKey`, `hashApiKey`, `looksLikeApiKey`, `API_SCOPES`. **Source of truth for the key format** — the mint script must match it. |
| `src/lib/api/auth.ts` | `authenticateApiKey(req)` — reads `Authorization: Bearer`, looks up the hash, checks active/not-revoked + that the partner account is active, best-effort `last_used_at` stamp. Also `hasScope`. |
| `src/lib/api/respond.ts` | `apiOk` / `apiError` — the uniform JSON envelope (`{ data }` / `{ error: { code, message } }`). |
| `src/app/api/v1/shipping/quote/route.ts` | `POST /api/v1/shipping/quote`. Read-only pricing. Auth → scope check → per-key rate limit (120/min) → validate → price via `liveGigFee` (GIG) or the `delivery_quote` RPC. |
| `scripts/mint-api-key.mjs` | Operator script to create a key for a merchant and print it **once**. Service-role; keep its key format/hashing in step with `keys.ts`. |
| `docs/api/README.md` | The **integrator-facing** API reference (auth, errors, the quote endpoint, roadmap). |

### Key format

`bnp_{test|live}_{40 base64url chars}`. Stored: SHA-256 hex of the full string,
plus a display prefix `bnp_{env}_{first 6 chars}`. The plaintext is shown once,
at creation, and is unrecoverable — lost ⇒ revoke + re-mint.

## How to get it running (do this first on the other machine)

1. Apply the migration to your Supabase DB (whatever this repo normally uses —
   `supabase db push`, the migration runner, or paste the SQL into the SQL
   editor). Confirm the `api_keys` table exists.
2. Make sure these are in the environment / `.env.local` (both are gitignored,
   so they did **not** come across in the push — copy them from the other
   machine or the Supabase dashboard):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY` (the **secret** service-role key, not anon)
3. Mint a test key against an **active** merchant:
   ```bash
   PARTNER_EMAIL=dev@cymcorp.com API_ENV=test API_NAME="Cymcorp sandbox" \
     node scripts/mint-api-key.mjs
   ```
4. Call the endpoint (replace host + key):
   ```bash
   curl -X POST http://localhost:3000/api/v1/shipping/quote \
     -H "Authorization: Bearer bnp_test_..." \
     -H "Content-Type: application/json" \
     -d '{ "method": "gig", "hub": "Lagos", "zone": "Ikeja", "weightKg": 2.5 }'
   ```

## Update 2026-12-23

- Migration 0047 is applied. Merchants create/revoke their own keys in
  **Dashboard → API keys** (`src/app/dashboard/developers`).
- **Phase 2 (orders + tracking) is built:** migration `0048_api_orders.sql`,
  `src/lib/api/orders.ts`, `POST/GET /api/v1/orders`,
  `GET /api/v1/orders/{orderRef}`. Scopes `orders:write` / `orders:read`.
  - Live orders are ordinary order lines (channel `api`, status Reserved),
    priced and checked like a dashboard order; the DB reserves stock and bills.
  - Test keys create **sandbox** orders kept only in `api_orders.sandbox`:
    no order lines, no stock, no billing, no warehouse alert.
  - `reference` (integrator's order id) is unique per merchant+environment and
    claimed before any write, so retries can't duplicate an order (409).
- Known gap (pre-existing, also true of dashboard orders): stock is checked
  in app code, so two simultaneous orders for the last units can oversell.

## Next candidates

- **Order status webhooks** (received → picked → dispatched → delivered).
- **Cancel order** while still `received`.
- **Inventory**: available stock per SKU.

## ⚠️ Repo convention — read before writing any code

Per `AGENTS.md`, this is **not stock Next.js** — APIs/conventions/file structure
may differ from training data. Read the relevant guide in
`node_modules/next/dist/docs/` before writing route/server code. That `AGENTS.md`
block is regenerated by `next dev`; commit it with your work to keep the tree
clean rather than reverting it.
