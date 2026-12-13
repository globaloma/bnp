import "server-only";

// A consistent JSON shape for every /api/v1 response, so integrators can rely
// on it. Success: { data: ... }. Error: { error: { code, message } }.

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

export function apiOk(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ data }), { status, headers: JSON_HEADERS });
}

export function apiError(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ error: { code, message } }), { status, headers: JSON_HEADERS });
}
