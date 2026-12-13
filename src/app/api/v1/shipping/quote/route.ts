import { z } from "zod";
import { authenticateApiKey, hasScope } from "@/lib/api/auth";
import { apiError, apiOk } from "@/lib/api/respond";
import { liveGigFee } from "@/lib/delivery-pricing";
import { methodLabel } from "@/lib/delivery-methods";
import { createAdminClient } from "@/lib/supabase/admin";
import { withinLimit } from "@/lib/spam-guard";
import { LOCATIONS, type WarehouseLocation } from "@/types/db";

// POST /api/v1/shipping/quote
// Prices a shipment for the authenticated merchant. Read-only: it never records
// an order or a quote, so it is safe for both test and live keys.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const body = z.object({
  method: z.string().trim().min(1).max(60),
  hub: z.enum(LOCATIONS as [WarehouseLocation, ...WarehouseLocation[]]),
  zone: z.string().trim().min(1).max(120).optional(),
  weightKg: z.number().min(0).max(100000).optional(),
});

export async function POST(req: Request): Promise<Response> {
  const result = await authenticateApiKey(req);
  if (!result.ok) return apiError(result.status, result.code, result.message);
  const { auth } = result;

  if (!hasScope(auth, "shipping:quote")) {
    return apiError(403, "insufficient_scope", "This key lacks the `shipping:quote` scope.");
  }

  // Keyed by the API key, so one merchant can't exhaust another's budget.
  if (!(await withinLimit("api:quote", auth.keyId, 120, 60))) {
    return apiError(429, "rate_limited", "Too many requests. Slow down and try again shortly.");
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return apiError(400, "invalid_json", "The request body must be valid JSON.");
  }

  const parsed = body.safeParse(raw);
  if (!parsed.success) {
    return apiError(400, "invalid_request", parsed.error.issues[0]?.message ?? "Invalid request.");
  }
  const { method, hub, zone, weightKg = 0 } = parsed.data;

  if (method === "own_rider") {
    return apiError(400, "unsupported_method", "`own_rider` cannot be priced through the API.");
  }
  if (method !== "walk_in" && !zone) {
    return apiError(400, "zone_required", "`zone` is required for this delivery method.");
  }

  let fee: number | null;
  if (method === "gig") {
    fee = await liveGigFee(hub, zone ?? "", weightKg);
    if (fee === null) {
      return apiError(422, "not_priceable", "GIG couldn't price this shipment. Try another method or zone.");
    }
  } else {
    const { data, error } = await createAdminClient().rpc("delivery_quote", {
      p_method: method,
      p_hub: hub,
      p_zone: zone ?? null,
      p_weight: weightKg,
    });
    if (error) {
      console.error("[api/shipping/quote] delivery_quote failed:", error.message);
      return apiError(503, "quote_unavailable", "Pricing is temporarily unavailable.");
    }
    if (data === null || data === undefined) {
      return apiError(422, "not_priceable", "No rate for this method, zone and weight.");
    }
    fee = Number(data);
  }

  return apiOk({
    method,
    label: methodLabel(method),
    hub,
    zone: zone ?? null,
    weightKg,
    fee,
    currency: "NGN",
    environment: auth.environment,
  });
}
