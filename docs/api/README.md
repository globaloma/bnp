# BNP Fulfillment API (v1)

The BNP API lets your systems price shipments and (soon) submit and track orders
for fulfilment from BNP's warehouses. This document covers **v1**.

> **Status.** The shipping **quote** endpoint is live. Order submission,
> shipment retrieval and status tracking are on the roadmap (see
> [Roadmap](#roadmap)); the shapes below for those may change.

- **Base URL:** `https://bnpfulfillment.com/api/v1` *(confirm your exact host)*
- **Format:** JSON request and response bodies; UTF-8.
- **Currency:** all amounts are in Nigerian Naira (NGN), as whole Naira.

---

## Authentication

Every request must send your API key as a **bearer token**:

```
Authorization: Bearer bnp_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

- Keys belong to a single merchant account; requests act as that merchant.
- Keys come in two environments:
  - `bnp_test_…` — **sandbox**: build and test freely. Quotes are priced
    normally; no real orders or billing are ever affected.
  - `bnp_live_…` — **production**.
- A key is shown **once**, when issued. Store it securely (a secrets manager /
  environment variable), never in client-side code or version control. If a key
  is exposed, ask BNP to revoke it and issue a new one.

To obtain keys, contact your BNP account manager. Start with a **test** key.

---

## Responses & errors

Success responses wrap the payload in `data`:

```json
{ "data": { "fee": 3500, "currency": "NGN" } }
```

Errors use a stable shape and an HTTP status code:

```json
{ "error": { "code": "invalid_api_key", "message": "The API key is invalid or has been revoked." } }
```

| Status | When |
|--------|------|
| `400`  | Malformed JSON or invalid parameters |
| `401`  | Missing, malformed, invalid or revoked key |
| `403`  | Key lacks the required scope, or the account is not active |
| `422`  | Valid request, but the shipment can't be priced (no rate / carrier declined) |
| `429`  | Rate limit exceeded |
| `5xx`  | Temporary server-side problem — retry with backoff |

**Rate limits:** up to **120 requests/minute per key**. Over the limit returns
`429`; back off and retry.

**Scopes:** keys are granted specific scopes. The quote endpoint needs
`shipping:quote`.

---

## Endpoints

### Get a shipping quote

`POST /api/v1/shipping/quote`

Prices a shipment for your account. **Read-only** — it never creates an order,
so it is safe to call as often as you need (within the rate limit) and behaves
identically for test and live keys.

**Scope:** `shipping:quote`

**Request body**

| Field      | Type   | Required | Notes |
|------------|--------|----------|-------|
| `method`   | string | yes      | Delivery method/carrier code, e.g. `gig`, `bnp_dispatch`, `ups`, or a custom carrier code BNP has configured. `walk_in` is free pickup; `own_rider` is not priceable here. |
| `hub`      | string | yes      | Origin warehouse: `Abuja`, `Lagos` or `USA`. |
| `zone`     | string | conditional | Destination zone/area. Required for all methods except `walk_in`. |
| `weightKg` | number | no       | Shipment weight in kg (default `0`). Used by weight-priced carriers such as GIG. |

**Example**

```bash
curl -X POST https://bnpfulfillment.com/api/v1/shipping/quote \
  -H "Authorization: Bearer bnp_test_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" \
  -H "Content-Type: application/json" \
  -d '{ "method": "gig", "hub": "Lagos", "zone": "Ikeja", "weightKg": 2.5 }'
```

**Response** `200 OK`

```json
{
  "data": {
    "method": "gig",
    "label": "GIG Logistics",
    "hub": "Lagos",
    "zone": "Ikeja",
    "weightKg": 2.5,
    "fee": 3500,
    "currency": "NGN",
    "environment": "test"
  }
}
```

If the shipment can't be priced (no rate for that method/zone/weight, or the
carrier declined), you get `422 not_priceable` — try another method or zone.

---

## Roadmap

Planned for v1, to be scoped with your integration team:

- **Create order** — submit an order for fulfilment (items, quantities,
  ship-to, chosen delivery method).
- **Get order / shipment** — retrieve an order and its shipment details.
- **Order status webhooks** — receive events as an order moves through
  received → picked → dispatched → delivered.
- **Inventory** — read stock levels per SKU.

Tell us which of these you need for launch and we'll firm up the contracts.
