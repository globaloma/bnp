# BNP Fulfillment API (v1)

The BNP API lets your systems price shipments and (soon) submit and track orders
for fulfilment from BNP's warehouses. This document covers **v1**.

> **Status.** Shipping **options** and **quote** are available for
> sandbox testing with a `bnp_test_` key. Order submission, shipment retrieval
> and status tracking are on the roadmap (see [Roadmap](#roadmap)).

- **Base URL:** `https://bnpfulfillment.com/api/v1`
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
  is exposed, revoke it and create a new one.

To get a key, sign in to your BNP merchant dashboard and open **API keys**
in the sidebar. There you can create test and live keys, see when each was last
used, and revoke any key instantly. Start with a **test** key.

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

**Scopes:** keys are granted specific scopes. Both shipping endpoints need
`shipping:quote`.

---

## Endpoints

### List shipping options

`GET /api/v1/shipping/options?hub={hub}`

Lists every delivery method you can quote from one warehouse, and the exact
`zone` values each accepts. Call it first (and cache it for a few hours) so
your checkout only offers destinations BNP can deliver to.

**Scope:** `shipping:quote` · **Rate limit:** 60 requests/minute per key

| Query  | Required | Notes |
|--------|----------|-------|
| `hub`  | yes      | `Abuja`, `Lagos` or `USA`. |

Each method has a `pricing` type:

| `pricing`             | Meaning |
|-----------------------|---------|
| `free`                | No charge (e.g. `walk_in` collection at Abuja). No zone needed. |
| `flat_by_zone`        | One fixed fee per zone, shown as `fee`. |
| `live_by_weight`      | Priced live by the carrier from the weight. Zones listed; get the fee from the quote endpoint. |
| `rate_card_by_weight` | Fixed fees by weight band (`minKg` inclusive, `maxKg` exclusive), shown in `weightBands`. |

**Response** `200 OK` (abridged)

```json
{
  "data": {
    "hub": "Lagos",
    "currency": "NGN",
    "environment": "test",
    "methods": [
      {
        "method": "bnp_dispatch",
        "label": "BNP Dispatch",
        "pricing": "flat_by_zone",
        "zones": [{ "zone": "Lagos Zone 1", "coverage": "Lagos Island, VI, Lekki Phase 1", "note": "Next day", "fee": 3000 }]
      },
      {
        "method": "gig",
        "label": "GIG Logistics",
        "pricing": "live_by_weight",
        "zones": [{ "zone": "Ikeja" }, { "zone": "Lekki" }]
      },
      {
        "method": "ups",
        "label": "UPS",
        "pricing": "rate_card_by_weight",
        "zones": [{ "zone": "USA", "weightBands": [{ "minKg": 0, "maxKg": 1, "fee": 45000 }] }]
      }
    ]
  }
}
```

The quote endpoint is always the final word on price; treat fees here as a
guide for building your menus.

---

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
| `zone`     | string | conditional | Destination zone, exactly as listed by [List shipping options](#list-shipping-options). Required for all methods except `walk_in`. |
| `weightKg` | number | no       | Shipment weight in kg (default `0`). Used by weight-priced carriers such as GIG. |

**Example**

```bash
curl -X POST https://bnpfulfillment.com/api/v1/shipping/quote \
  -H "Authorization: Bearer bnp_test_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" \
  -H "Content-Type: application/json" \
  -d '{ "method": "bnp_dispatch", "hub": "Lagos", "zone": "Lagos Zone 1" }'
```

**Response** `200 OK`

```json
{
  "data": {
    "method": "bnp_dispatch",
    "label": "BNP Dispatch",
    "hub": "Lagos",
    "zone": "Lagos Zone 1",
    "weightKg": 0,
    "fee": 3000,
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
