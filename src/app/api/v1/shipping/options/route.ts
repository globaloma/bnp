import { authenticateApiKey, hasScope } from "@/lib/api/auth";
import { apiError, apiOk } from "@/lib/api/respond";
import { loadDeliveryOptions } from "@/lib/delivery-pricing";
import { methodLabel } from "@/lib/delivery-methods";
import { createAdminClient } from "@/lib/supabase/admin";
import { withinLimit } from "@/lib/spam-guard";
import { LOCATIONS, type WarehouseLocation } from "@/types/db";

// GET /api/v1/shipping/options?hub=Lagos
// What an integrator can quote from one warehouse: every delivery method, and
// for each the exact `zone` values POST /api/v1/shipping/quote accepts. Without
// this an integrator would have to guess zone names. Read-only.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type WeightBand = { minKg: number; maxKg: number; fee: number };
type ZoneOption = { zone: string; coverage?: string | null; note?: string | null; fee?: number; weightBands?: WeightBand[] };
type MethodOption = {
  method: string;
  label: string;
  /** free | flat_by_zone | live_by_weight | rate_card_by_weight */
  pricing: string;
  /** Only for flat/rate-card methods; live methods are priced by the quote endpoint. */
  zones: ZoneOption[];
};

export async function GET(req: Request): Promise<Response> {
  const result = await authenticateApiKey(req);
  if (!result.ok) return apiError(result.status, result.code, result.message);
  const { auth } = result;

  if (!hasScope(auth, "shipping:quote")) {
    return apiError(403, "insufficient_scope", "This key lacks the `shipping:quote` scope.");
  }
  if (!(await withinLimit("api:options", auth.keyId, 60, 60))) {
    return apiError(429, "rate_limited", "Too many requests. Slow down and try again shortly.");
  }

  const hub = new URL(req.url).searchParams.get("hub");
  if (!hub || !LOCATIONS.includes(hub as WarehouseLocation)) {
    return apiError(400, "invalid_request", `\`hub\` must be one of: ${LOCATIONS.join(", ")}.`);
  }

  let opts;
  try {
    opts = await loadDeliveryOptions(createAdminClient(), hub as WarehouseLocation, auth.partnerId);
  } catch (err) {
    console.error("[api/shipping/options] load failed:", err);
    return apiError(503, "options_unavailable", "Delivery options are temporarily unavailable.");
  }

  const methods: MethodOption[] = [];

  if (opts.walkIn) {
    methods.push({ method: "walk_in", label: methodLabel("walk_in"), pricing: "free", zones: [] });
  }

  if (opts.dispatchZones.length) {
    methods.push({
      method: "bnp_dispatch",
      label: methodLabel("bnp_dispatch"),
      pricing: "flat_by_zone",
      zones: opts.dispatchZones.map((z) => ({ zone: z.name, coverage: z.coverage, note: z.note, fee: z.rate })),
    });
  }

  // Live GIG: zones are GIG's destination stations; the fee depends on weight
  // and comes only from the quote endpoint.
  if (opts.gigLive?.length) {
    methods.push({
      method: "gig",
      label: methodLabel("gig", opts.carriers),
      pricing: "live_by_weight",
      zones: opts.gigLive.map((zone) => ({ zone })),
    });
  }

  // Rate-card carriers (UPS, custom carriers, and GIG when live GIG is off).
  const byCarrier = new Map<string, Map<string, WeightBand[]>>();
  for (const r of opts.rates) {
    if (r.carrier === "gig" && opts.gigLive?.length) continue;
    const zones = byCarrier.get(r.carrier) ?? new Map<string, WeightBand[]>();
    const bands = zones.get(r.zone) ?? [];
    bands.push({ minKg: r.min, maxKg: r.max, fee: r.rate });
    zones.set(r.zone, bands);
    byCarrier.set(r.carrier, zones);
  }
  for (const [carrier, zones] of byCarrier) {
    methods.push({
      method: carrier,
      label: methodLabel(carrier, opts.carriers),
      pricing: "rate_card_by_weight",
      zones: [...zones].map(([zone, bands]) => ({
        zone,
        weightBands: bands.sort((a, b) => a.minKg - b.minKg),
      })),
    });
  }

  return apiOk({ hub, currency: "NGN", methods, environment: auth.environment });
}
