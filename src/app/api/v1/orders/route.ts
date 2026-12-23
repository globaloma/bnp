import { authenticateApiKey, hasScope } from "@/lib/api/auth";
import { apiError, apiOk } from "@/lib/api/respond";
import {
  createApiOrder,
  createOrderBody,
  decodeCursor,
  encodeCursor,
  fromSandbox,
  loadLiveOrders,
  type ApiOrder,
} from "@/lib/api/orders";
import { createAdminClient } from "@/lib/supabase/admin";
import { withinLimit } from "@/lib/spam-guard";

// POST /api/v1/orders  - submit an order for fulfilment.
// GET  /api/v1/orders  - list orders submitted through the API, newest first,
//                        or find one by your reference (?reference=...).
//
// Test keys create sandbox orders: fully validated and priced, but no stock is
// held, nothing is billed and the warehouse never sees them.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  const result = await authenticateApiKey(req);
  if (!result.ok) return apiError(result.status, result.code, result.message);
  const { auth } = result;

  if (!hasScope(auth, "orders:write")) {
    return apiError(403, "insufficient_scope", "This key lacks the `orders:write` scope.");
  }
  if (!(await withinLimit("api:orders:write", auth.keyId, 60, 60))) {
    return apiError(429, "rate_limited", "Too many requests. Slow down and try again shortly.");
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return apiError(400, "invalid_json", "The request body must be valid JSON.");
  }
  const parsed = createOrderBody.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? ` (${issue.path.join(".")})` : "";
    return apiError(400, "invalid_request", `${issue?.message ?? "Invalid request."}${where}`);
  }

  const created = await createApiOrder(auth, parsed.data);
  if (!created.ok) return apiError(created.status, created.code, created.message);
  return apiOk(created.order, 201);
}

export async function GET(req: Request): Promise<Response> {
  const result = await authenticateApiKey(req);
  if (!result.ok) return apiError(result.status, result.code, result.message);
  const { auth } = result;

  if (!hasScope(auth, "orders:read")) {
    return apiError(403, "insufficient_scope", "This key lacks the `orders:read` scope.");
  }
  if (!(await withinLimit("api:orders:read", auth.keyId, 120, 60))) {
    return apiError(429, "rate_limited", "Too many requests. Slow down and try again shortly.");
  }

  const params = new URL(req.url).searchParams;
  const reference = params.get("reference")?.trim() || null;
  const limitRaw = params.get("limit");
  const limit = limitRaw === null ? 20 : Number(limitRaw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return apiError(400, "invalid_request", "`limit` must be a whole number from 1 to 100.");
  }
  const cursorParam = params.get("cursor");
  const cursor = cursorParam ? decodeCursor(cursorParam) : null;
  if (cursorParam && !cursor) {
    return apiError(400, "invalid_request", "`cursor` is not valid. Pass back the `nextCursor` you were given.");
  }

  const admin = createAdminClient();
  let query = admin
    .from("api_orders")
    .select("order_ref, reference, sandbox, created_at")
    .eq("partner_id", auth.partnerId)
    .eq("environment", auth.environment)
    .order("created_at", { ascending: false })
    .limit(limit + 1);
  if (reference) query = query.eq("reference", reference);
  if (cursor) query = query.lt("created_at", cursor);

  const { data: rows, error } = await query;
  if (error) {
    console.error("[api/orders] list failed:", error.message);
    return apiError(503, "orders_unavailable", "Orders are temporarily unavailable.");
  }

  const page = (rows ?? []).slice(0, limit);
  const hasMore = (rows ?? []).length > limit;

  let orders: ApiOrder[];
  if (auth.environment === "test") {
    orders = page.map((r) => fromSandbox(r.sandbox as ApiOrder));
  } else {
    let live: Map<string, ApiOrder>;
    try {
      live = await loadLiveOrders(admin, auth.partnerId, page.map((r) => r.order_ref as string));
    } catch (err) {
      console.error("[api/orders] load failed:", err instanceof Error ? err.message : err);
      return apiError(503, "orders_unavailable", "Orders are temporarily unavailable.");
    }
    // An order whose lines were removed (e.g. deleted by staff) is skipped.
    orders = page.flatMap((r) => live.get(r.order_ref as string) ?? []);
  }

  return apiOk({
    orders,
    nextCursor: hasMore ? encodeCursor(page[page.length - 1].created_at as string) : null,
  });
}
