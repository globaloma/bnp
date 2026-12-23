"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { gigConfigured, gigStations } from "@/lib/gig";
import { liveGigFee } from "@/lib/delivery-pricing";

// Delivery rates (migration 0029). Admins write these tables directly; the
// row-level policies only let admins change them.

type Result = { ok: true; message?: string } | { ok: false; error: string };

const hub = z.enum(["Abuja", "Lagos", "USA"]);

const zoneSchema = z.object({
  id: z.string().uuid().optional(),
  hub,
  name: z.string().trim().min(1, "Give the area a name").max(80),
  coverage: z.string().trim().max(300),
  rate: z.coerce.number().min(0, "Enter a rate of 0 or more").max(10_000_000),
  note: z.string().trim().max(200),
  active: z.boolean(),
});

export async function saveDispatchZone(input: z.input<typeof zoneSchema>): Promise<Result> {
  const parsed = zoneSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const z0 = parsed.data;
  const supabase = await createClient();
  const row = {
    hub: z0.hub,
    name: z0.name,
    coverage: z0.coverage || null,
    rate: z0.rate,
    note: z0.note || null,
    active: z0.active,
  };
  const { error } = z0.id
    ? await supabase.from("dispatch_zones").update(row).eq("id", z0.id)
    : await supabase.from("dispatch_zones").insert({ ...row, sort: 99 });
  if (error) {
    return { ok: false, error: error.code === "23505" ? "There's already an area with that name." : error.message };
  }
  revalidatePath("/admin/delivery");
  return { ok: true };
}

const areaRow = z.object({
  area: z.string().trim().min(1, "area is empty").max(80),
  price: z
    .string()
    .transform((v) => Number(v.replace(/[^0-9.]/g, "")))
    .pipe(z.number().min(0, "price must be 0 or more").max(10_000_000)),
  zone: z.string().trim().max(300).optional().default(""),
  note: z.string().trim().max(200).optional().default(""),
});

/**
 * BNP Dispatch areas from a CSV: area,price[,zone][,note]. Each area is added
 * or updated (matched by name, ignoring case). Rows with no price are skipped,
 * so a "not covered" list can sit in the same sheet. With `replace`, areas in
 * this hub that aren't in the file are switched off.
 */
export async function uploadDispatchAreas(
  hubName: string,
  rows: Record<string, string>[],
  replace: boolean,
): Promise<Result> {
  const hubParsed = hub.safeParse(hubName);
  if (!hubParsed.success) return { ok: false, error: "Unknown warehouse." };
  if (rows.length === 0) return { ok: false, error: "The file has no rows." };
  if (rows.length > 1000) return { ok: false, error: "Upload at most 1,000 areas at a time." };

  // Accept common header spellings: Area/Location/Name, Price/Rate/Fee.
  const pick = (r: Record<string, string>, keys: string[]) => {
    for (const [k, v] of Object.entries(r)) {
      if (keys.includes(k.trim().toLowerCase())) return (v ?? "").toString();
    }
    return "";
  };

  const parsed: z.output<typeof areaRow>[] = [];
  let skipped = 0;
  for (const [i, r] of rows.entries()) {
    const raw = {
      area: pick(r, ["area", "location", "name", "area name"]),
      price: pick(r, ["price", "rate", "fee", "price_ngn", "rate_ngn", "price (ngn)"]),
      zone: pick(r, ["zone", "group", "coverage"]),
      note: pick(r, ["note", "notes"]),
    };
    if (!raw.area.trim() && !raw.price.trim()) continue;
    if (!raw.price.replace(/[^0-9.]/g, "")) {
      skipped++;
      continue;
    }
    const row = areaRow.safeParse(raw);
    if (!row.success) return { ok: false, error: `Row ${i + 2}: ${row.error.issues[0].message}` };
    parsed.push(row.data);
  }
  if (parsed.length === 0) return { ok: false, error: "No rows had an area and a price. Columns: area, price." };

  const supabase = await createClient();
  const { data: existing, error: readError } = await supabase
    .from("dispatch_zones")
    .select("id, name")
    .eq("hub", hubParsed.data);
  if (readError) return { ok: false, error: readError.message };
  const byName = new Map((existing ?? []).map((e) => [e.name.toLowerCase(), e.id as string]));

  const seen = new Set<string>();
  let added = 0;
  let updated = 0;
  for (const [i, a] of parsed.entries()) {
    const key = a.area.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const row = { coverage: a.zone || null, rate: a.price, note: a.note || null, active: true, sort: i + 1 };
    const id = byName.get(key);
    const { error } = id
      ? await supabase.from("dispatch_zones").update(row).eq("id", id)
      : await supabase.from("dispatch_zones").insert({ ...row, hub: hubParsed.data, name: a.area });
    if (error) return { ok: false, error: `${a.area}: ${error.message}` };
    if (id) updated++;
    else added++;
  }

  let switchedOff = 0;
  if (replace) {
    const off = (existing ?? []).filter((e) => !seen.has(e.name.toLowerCase())).map((e) => e.id as string);
    if (off.length) {
      const { error } = await supabase.from("dispatch_zones").update({ active: false }).in("id", off);
      if (error) return { ok: false, error: error.message };
      switchedOff = off.length;
    }
  }

  revalidatePath("/admin/delivery");
  const parts = [`${added} added`, `${updated} updated`];
  if (switchedOff) parts.push(`${switchedOff} switched off`);
  if (skipped) parts.push(`${skipped} without a price skipped`);
  return { ok: true, message: `${hubParsed.data} areas: ${parts.join(", ")}.` };
}

const rateRow = z
  .object({
    origin_hub: hub,
    destination_zone: z.string().trim().min(1, "destination_zone is empty").max(120),
    weight_min_kg: z.coerce.number().min(0),
    weight_max_kg: z.coerce.number().positive(),
    rate_ngn: z.coerce.number().min(0),
    effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "effective_from must look like 2026-11-01"),
    effective_to: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  })
  .refine((r) => r.weight_max_kg > r.weight_min_kg, "weight_max_kg must be more than weight_min_kg");

// Reserved delivery methods a carrier code must never collide with.
const RESERVED_METHODS = ["bnp_dispatch", "walk_in", "own_rider"];

/** A carrier code (slug) from a company name, e.g. "DHL Express" -> "dhl_express". */
function carrierCode(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 20);
}

/** Adds a logistics company so its rate card can be uploaded. */
export async function createCarrier(name: string): Promise<Result> {
  const label = name.trim();
  if (label.length < 2 || label.length > 60) return { ok: false, error: "Enter the company name." };
  const code = carrierCode(label);
  if (code.length < 2) return { ok: false, error: "Use a name with at least two letters or numbers." };
  if (RESERVED_METHODS.includes(code)) return { ok: false, error: "That name is reserved. Pick another." };

  const supabase = await createClient();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) return { ok: false, error: "Admins only." };
  const { error } = await supabase.from("carriers").insert({ code, label });
  if (error) {
    return { ok: false, error: error.code === "23505" ? "There's already a carrier with that name." : error.message };
  }
  revalidatePath("/admin/delivery");
  return { ok: true, message: `${label} added. Upload its rate card to start offering it.` };
}

/**
 * Replaces a carrier's rate card: the rows in the file become the live rates
 * and that carrier's previous rates are switched off (kept for history).
 */
export async function uploadRateCard(carrier: string, rows: Record<string, string>[]): Promise<Result> {
  const code = carrier.trim().toLowerCase();
  const supabase = await createClient();
  const { data: known } = await supabase.from("carriers").select("label, active").eq("code", code).maybeSingle();
  if (!known) return { ok: false, error: "Unknown carrier. Add the company first." };
  if (!known.active) return { ok: false, error: `${known.label} is switched off.` };
  if (rows.length === 0) return { ok: false, error: "The file has no rows." };
  if (rows.length > 5000) return { ok: false, error: "Keep the file under 5,000 rows." };

  const clean = [];
  for (const [i, raw] of rows.entries()) {
    const r = rateRow.safeParse({
      origin_hub: raw.origin_hub?.trim(),
      destination_zone: raw.destination_zone,
      weight_min_kg: raw.weight_min_kg,
      weight_max_kg: raw.weight_max_kg,
      rate_ngn: raw.rate_ngn?.replace(/[,₦\s]/g, ""),
      effective_from: raw.effective_from?.trim() || new Date().toISOString().slice(0, 10),
      effective_to: raw.effective_to?.trim() ?? "",
    });
    if (!r.success) {
      const issue = r.error.issues[0];
      const field = issue.path[0] ? `${String(issue.path[0])}: ` : "";
      return { ok: false, error: `Row ${i + 2}: ${field}${issue.message}` };
    }
    clean.push(r.data);
  }

  const batch = crypto.randomUUID();
  const { error: insertError } = await supabase.from("delivery_rate_cards").insert(
    clean.map((r) => ({
      carrier: code,
      origin_hub: r.origin_hub,
      destination_zone: r.destination_zone,
      weight_min_kg: r.weight_min_kg,
      weight_max_kg: r.weight_max_kg,
      rate: r.rate_ngn,
      effective_from: r.effective_from,
      effective_to: r.effective_to || null,
      upload_batch: batch,
    })),
  );
  if (insertError) return { ok: false, error: insertError.message };

  const { error: offError } = await supabase
    .from("delivery_rate_cards")
    .update({ is_active: false })
    .eq("carrier", code)
    .eq("is_active", true)
    .neq("upload_batch", batch);
  if (offError) return { ok: false, error: offError.message };

  revalidatePath("/admin/delivery");
  return { ok: true, message: `${clean.length} ${known.label} rate${clean.length === 1 ? "" : "s"} are now live.` };
}

export async function switchOffCarrier(carrier: string): Promise<Result> {
  const code = carrier.trim().toLowerCase();
  const supabase = await createClient();
  const { data: known } = await supabase.from("carriers").select("label").eq("code", code).maybeSingle();
  if (!known) return { ok: false, error: "Unknown carrier." };
  const { error } = await supabase
    .from("delivery_rate_cards")
    .update({ is_active: false })
    .eq("carrier", code)
    .eq("is_active", true);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/delivery");
  return { ok: true, message: `${known.label} is no longer offered.` };
}

const settingsSchema = z.object({
  markupPercent: z.coerce.number().min(0, "Markup can't be negative").max(200),
  abujaLat: z.coerce.number().min(-90).max(90),
  abujaLng: z.coerce.number().min(-180).max(180),
  lagosLat: z.coerce.number().min(-90).max(90),
  lagosLng: z.coerce.number().min(-180).max(180),
});

export async function saveDeliverySettings(input: z.input<typeof settingsSchema>): Promise<Result> {
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase
    .from("delivery_settings")
    .update({
      gig_markup: Math.round(d.markupPercent * 100) / 10000,
      abuja_lat: d.abujaLat,
      abuja_lng: d.abujaLng,
      lagos_lat: d.lagosLat,
      lagos_lng: d.lagosLng,
      updated_at: new Date().toISOString(),
    })
    .eq("id", true);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/delivery");
  return { ok: true, message: "Saved." };
}

/** Asks GIG for one Abuja to Lagos price, to check the connection works. */
export async function testGig(): Promise<Result> {
  const supabase = await createClient();
  const { data: isAdmin } = await supabase.rpc("is_admin");
  if (!isAdmin) return { ok: false, error: "Admins only." };
  if (!gigConfigured()) return { ok: false, error: "GIG isn't connected yet: GIG_EMAIL and GIG_PASSWORD aren't set." };
  try {
    const stations = await gigStations();
    const lagos = stations.find((s) => s.name === "Lagos")?.name ?? stations[0]?.name;
    if (!lagos) return { ok: false, error: "GIG returned no destinations." };
    const fee = await liveGigFee("Abuja", lagos, 1);
    if (fee === null) return { ok: false, error: `Signed in to GIG (${stations.length} destinations) but couldn't get a price. Check the server log.` };
    return { ok: true, message: `GIG works: 1 kg Abuja to ${lagos} costs customers ₦${fee.toLocaleString("en-NG")} (with markup).` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "GIG didn't respond." };
  }
}
