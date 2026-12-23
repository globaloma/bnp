import { authenticateApiKey, hasScope } from "@/lib/api/auth";
import { apiError, apiOk } from "@/lib/api/respond";
import { fromSandbox, loadLiveOrders, type ApiOrder } from "@/lib/api/orders";
import { createAdminClient } from "@/lib/supabase/admin";
import { withinLimit } from "@/lib/spam-guard";

// GET /api/v1/orders/{orderRef}
// One order with its current status, items, delivery and tracking details.
// A live key can look up any of the merchant's orders, including ones created
// in the dashboard or storefront; a test key sees only its sandbox orders.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: RouteContext<"/api/v1/orders/[orderRef]">): Promise<Response> {
  const result = await authenticateApiKey(req);
  if (!result.ok) return apiError(result.status, result.code, result.message);
  const { auth } = result;

  if (!hasScope(auth, "orders:read")) {
    return apiError(403, "insufficient_scope", "This key lacks the `orders:read` scope.");
  }
  if (!(await withinLimit("api:orders:read", auth.keyId, 120, 60))) {
    return apiError(429, "rate_limited", "Too many requests. Slow down and try again shortly.");
  }

  const { orderRef: rawRef } = await ctx.params;
  const orderRef = decodeURIComponent(rawRef).trim().toUpperCase();
  if (!/^[A-Z0-9-]{3,40}$/.test(orderRef)) {
    return apiError(404, "order_not_found", "No order with that reference.");
  }

  const admin = createAdminClient();

  if (auth.environment === "test") {
    const { data } = await admin
      .from("api_orders")
      .select("sandbox")
      .eq("partner_id", auth.partnerId)
      .eq("environment", "test")
      .eq("order_ref", orderRef)
      .maybeSingle();
    if (!data?.sandbox) return apiError(404, "order_not_found", "No sandbox order with that reference.");
    return apiOk(fromSandbox(data.sandbox as ApiOrder));
  }

  try {
    const orders = await loadLiveOrders(admin, auth.partnerId, [orderRef]);
    const order = orders.get(orderRef);
    if (!order) return apiError(404, "order_not_found", "No order with that reference.");
    return apiOk(order);
  } catch (err) {
    console.error("[api/orders] get failed:", err instanceof Error ? err.message : err);
    return apiError(503, "orders_unavailable", "Orders are temporarily unavailable.");
  }
}
