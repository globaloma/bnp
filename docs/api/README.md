# BNP Fulfillment API (v1)

The BNP API lets your systems price shipments, submit orders for fulfilment
from BNP's warehouses, and track them through to delivery. This document covers **v1**.

> **Status.** Shipping options and quotes, order submission and order
> tracking are available. Build against a `bnp_test_` key first: test orders
> are fully validated and priced but never reach the warehouse or your bill.

- **Base URL:** `https://bnpfulfillment.com/api/v1`
- **Format:** JSON request and response bodies; UTF-8.
- **Currency:** all amounts are in Nigerian Naira (NGN), to at most 2 decimal places.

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
| `404`  | The order doesn't exist on your account |
| `409`  | An order with that `reference` already exists |
| `422`  | Valid request that can't be fulfilled (no rate, unknown SKU, not enough stock) |
| `429`  | Rate limit exceeded |
| `5xx`  | Temporary server-side problem — retry with backoff |

**Rate limits:** up to **120 requests/minute per key** (60/minute for
creating orders and listing shipping options). Over the limit returns
`429`; back off and retry.

**Scopes:** keys are granted specific scopes: `shipping:quote` for the
shipping endpoints, `orders:write` to create orders and `orders:read` to
retrieve them. Keys created in your dashboard have all three.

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

### Create an order

`POST /api/v1/orders`

Submits an order for BNP to pick, pack and deliver from your stock. Items are
priced from your BNP catalogue and delivery is priced exactly like
[Get a shipping quote](#get-a-shipping-quote); both are returned in the
response and billed to your BNP account.

- **Live key:** the order goes to the warehouse straight away and the stock is
  reserved for it.
- **Test key:** a **sandbox** order. Every check runs and the order is priced,
  but no stock is held, nothing is billed and the warehouse never sees it. You
  can fetch it back like a live order; its status stays `received`.

**Scope:** `orders:write` · **Rate limit:** 60 requests/minute per key

**Request body**

| Field               | Type    | Required | Notes |
|---------------------|---------|----------|-------|
| `reference`         | string  | yes      | **Your** order id (max 100 chars). Must be unique per environment: sending it again returns `409 duplicate_reference` instead of a second order, so retries are always safe. |
| `customer.name`     | string  | yes      | Recipient's name. |
| `customer.phone`    | string  | no       | Recipient's phone; strongly recommended for delivery. |
| `customer.email`    | string  | no       | Recipient's email. |
| `customer.address`  | string  | conditional | Delivery address. Required for every method except `walk_in`. |
| `items[]`           | array   | yes      | 1–50 items. The same SKU listed twice is combined. |
| `items[].sku`       | string  | yes      | Your product's SKU on BNP (shown in your BNP inventory). |
| `items[].quantity`  | integer | yes      | Units, 1 or more. |
| `delivery.method`   | string  | yes      | As in [List shipping options](#list-shipping-options). `own_rider` isn't accepted. |
| `delivery.zone`     | string  | conditional | As in List shipping options. Required for every method except `walk_in`. |
| `delivery.pickupAt` | string  | conditional | `walk_in` only: when the customer collects, ISO 8601 with offset, e.g. `2026-12-30T14:00:00+01:00`. |
| `notes`             | string  | no       | Shown to the warehouse (max 1000 chars). |

All items must be stocked at the same warehouse; the order ships from there.
Shipment weight comes from your catalogue, so you don't send it.

**Example**

```bash
curl -X POST https://bnpfulfillment.com/api/v1/orders \
  -H "Authorization: Bearer bnp_test_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" \
  -H "Content-Type: application/json" \
  -d '{
    "reference": "SO-10042",
    "customer": { "name": "Ada Obi", "phone": "08031234567", "address": "12 Admiralty Way, Lekki" },
    "items": [ { "sku": "TEE-BLK-M", "quantity": 2 } ],
    "delivery": { "method": "bnp_dispatch", "zone": "Lagos Zone 1" }
  }'
```

**Response** `201 Created`: the [order](#the-order-object).

**Errors specific to this endpoint**

| Status | Code | Meaning |
|--------|------|---------|
| `400` | `invalid_request`, `zone_required`, `address_required`, `pickup_time_required`, `pickup_time_past`, `unsupported_method` | Fix the request and resend. |
| `403` | `account_on_hold` | New orders are paused on your account (overdue invoice or wallet below minimum). |
| `409` | `duplicate_reference` | An order with this `reference` already exists; the message names its `orderRef`. |
| `422` | `unknown_sku` | A SKU isn't on your account. |
| `422` | `insufficient_stock` | Not enough available stock; the message lists each SKU's available quantity. |
| `422` | `mixed_locations` | Items are stocked at different warehouses; split the order. |
| `422` | `not_priceable` | The delivery method/zone can't be priced. |

---

### Get an order

`GET /api/v1/orders/{orderRef}`

Returns one [order](#the-order-object) with its current status and tracking
details. Poll it to follow an order through to delivery. With a live key you
can look up any order on your account, including ones created in your BNP
dashboard; a test key sees only its sandbox orders.

**Scope:** `orders:read` · **Rate limit:** 120 requests/minute per key

`404 order_not_found` if there's no such order on your account.

---

### List orders

`GET /api/v1/orders`

Orders you created through the API (in the key's environment), newest first.

**Scope:** `orders:read` · **Rate limit:** 120 requests/minute per key

| Query param | Notes |
|-------------|-------|
| `reference` | Find the order with **your** reference, e.g. to check whether a timed-out request went through. |
| `limit`     | 1–100, default 20. |
| `cursor`    | Pass the previous response's `nextCursor` to get the next page. |

**Response** `200 OK`

```json
{ "data": { "orders": [ { "orderRef": "BNP-7K2QX9", "...": "..." } ], "nextCursor": null } }
```

`nextCursor` is `null` on the last page.

---

### The order object

```json
{
  "orderRef": "BNP-7K2QX9",
  "reference": "SO-10042",
  "environment": "live",
  "status": "dispatched",
  "createdAt": "2026-12-23T10:15:00.000Z",
  "customer": { "name": "Ada Obi", "phone": "08031234567", "email": null, "address": "12 Admiralty Way, Lekki" },
  "items": [
    { "sku": "TEE-BLK-M", "name": "Classic Tee (Black, M)", "quantity": 2, "unitPrice": 8500, "vat": 0, "total": 17000, "status": "dispatched" }
  ],
  "delivery": {
    "method": "bnp_dispatch",
    "zone": "Lagos Zone 1",
    "fee": 3000,
    "hub": "Lagos",
    "trackingNumber": null,
    "pickupAt": null,
    "dispatchedAt": "2026-12-23T15:40:00.000Z",
    "deliveredAt": null
  },
  "notes": null,
  "totals": { "subtotal": 17000, "vat": 0, "delivery": 3000, "total": 20000, "currency": "NGN" }
}
```

- `orderRef` is BNP's order number; `reference` is yours (`null` for orders
  not created through the API).
- `trackingNumber` is set when a carrier (e.g. GIG) issues one.

**Statuses** (the order's `status` is that of its least-advanced item):

| Status | Meaning |
|--------|---------|
| `received` | Accepted; stock reserved, waiting to be picked. |
| `picking` | Being picked in the warehouse. |
| `packed` | Packed and labelled, waiting for the rider/carrier. |
| `dispatched` | Handed to the rider/carrier, on its way. |
| `delivery_failed` | A delivery attempt failed; BNP will retry or contact the customer. |
| `delivered` | The customer has it. |
| `returned` | Came back to the warehouse. |
| `damaged` | Lost or damaged in transit. |
| `cancelled` | Cancelled before dispatch. |

---

## Roadmap

Next, to be scoped with your integration team:

- **Order status webhooks**: BNP calls your URL as an order moves through
  received → picked → dispatched → delivered, instead of you polling.
- **Cancel an order** before it's picked.
- **Inventory**: read available stock per SKU.

Tell us which of these you need for launch.
