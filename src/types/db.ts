export type WarehouseLocation = "Abuja" | "Lagos" | "USA";
export type PartnerStatus = "pending" | "active" | "suspended";
export type PartnerRole = "merchant" | "fulfillment_center";
export type OrderStatus =
  | "Created"
  | "Reserved"
  | "Picking"
  | "Packed"
  | "Dispatched"
  | "Delivered"
  | "Returned"
  | "Damaged"
  | "Cancelled";
export type OrderRider = "BNP Fleet" | "Own Rider" | "Pickup";
export type OrderChannel = "dashboard" | "storefront" | "marketplace" | "api";
export type OrderPaymentStatus = "pending" | "paid" | "failed";
export type OrderDiscountType = "fixed" | "percentage";
export type WalletTxnType = "Top-up" | "Deduction" | "Reward" | "Adjustment" | "Sale";
export type ReturnStatus = "Under Review" | "Approved" | "Rejected" | "Resolved";

export type Partner = {
  id: string;
  business_name: string;
  contact_name: string;
  email: string;
  /** Short unique code prefixed to this merchant's SKU barcodes, e.g. WALK. */
  code: string;
  phone: string | null;
  category: string | null;
  status: PartnerStatus;
  role: PartnerRole;
  is_admin: boolean;
  /** Warehouse accounts only: may approve stock adjustments (admins can too). */
  is_supervisor: boolean;
  /** Merchant plan (Technical Specification v2, section 2). */
  plan_type: "standard" | "enterprise";
  plan_changed_at: string | null;
  /**
   * Billable floor space in m², billed monthly. Now derived from the crate and
   * pallet counts below (migration 0035); a taller pallet stack raises it.
   */
  storage_sqm: number;
  /** Crates of small items in storage (0035). */
  storage_crates: number;
  /** Pallets of bulky/stacked items in storage (0035). */
  storage_pallets: number;
  /** How high the pallets are stacked, in metres; scales the pallet charge (0035). */
  storage_pallet_height_m: number;
  /** Enterprise: name and contact of their account manager. */
  account_manager: string | null;
  /** Standard: an invoice is overdue, so new orders and deliveries pause. */
  billing_locked: boolean;
  /** BNP-owned account: never auto-locked for overdue invoices (0044). */
  billing_exempt: boolean;
  /** Email this merchant a summary of last month's orders on the 1st (0046). */
  monthly_summary_email: boolean;
  /** Server-only: last order-summary period emailed, for once-a-month sending (0046). */
  order_summary_month: string | null;
  /** Enterprise: wallet at or below the minimum, so picking and dispatch pause. */
  orders_paused: boolean;
  /** Enterprise: wallet not funded above the minimum at month end, so new orders are blocked (0032). */
  wallet_locked: boolean;
  wallet_locked_at: string | null;
  wallet_alert: "ok" | "low" | "floor";
  slug: string;
  charges_vat: boolean;
  wallet_balance: number;
  wallet_buffer: number;
  bank_code: string | null;
  bank_account_number: string | null;
  bank_account_name: string | null;
  paystack_recipient_code: string | null;
  logo_url: string | null;
  store_description: string | null;
  store_whatsapp: string | null;
  store_instagram: string | null;
  /** Products appear on BNP Shop unless the merchant switches this off (0033). */
  marketplace_enabled: boolean;
  created_at: string;
  updated_at: string;
};

export type Product = {
  id: string;
  partner_id: string;
  name: string;
  sku: string | null;
  category: string | null;
  cost_price: number;
  sale_price: number;
  /** Lower price customers pay while set (migration 0030). */
  promo_price: number | null;
  vat: number;
  stock: number;
  location: WarehouseLocation;
  shipping_fee: number;
  pickup_enabled: boolean;
  image_url: string | null;
  description: string | null;
  /** Physically in the warehouse. */
  on_hand: number;
  /** Promised to open orders, not yet dispatched. */
  allocated: number;
  /** Received but not yet put away into a bin, so not yet sellable. */
  staged: number;
  /** Returned damaged, held apart until a supervisor writes it off or restocks it. */
  quarantined: number;
  /** Email the merchant when available stock falls to this; null means the default. */
  low_stock_threshold: number | null;
  /** Set once an alert has gone out for the current drop; clears on restock. */
  low_stock_alerted: boolean;
  /** Value per unit, for insurance and stock valuation. Locked once set. */
  declared_value: number | null;
  declared_value_locked_at: string | null;
  /** kg per unit, for weight-priced delivery (migration 0029). */
  weight_kg: number | null;
  /** Colour/size of this SKU, e.g. "Red" or "Large". */
  variant: string | null;
  /** Shared by every variant of the same product. */
  group_id: string | null;
  /** Code 128 value on the SKU label, e.g. WALK-HAT-RED. */
  barcode: string | null;
  /** The merchant's own retail barcode (EAN/UPC), if the item has one. */
  retail_barcode: string | null;
  published: boolean;
  /** Enterprise storage billing (migration 0038): carton/pallet config per SKU. */
  units_per_carton: number | null;
  cartons_per_pallet: number | null;
  carton_l_cm: number | null;
  carton_w_cm: number | null;
  carton_h_cm: number | null;
  carton_weight_kg: number | null;
  storage_conditions: string | null;
  last_moved_at: string;
  created_at: string;
};

export type Invoice = {
  id: string;
  number: string;
  partner_id: string;
  /** First day of the month billed. */
  period: string;
  storage_sqm: number;
  storage_amount: number;
  sales_value: number;
  fulfillment_rate: number;
  fulfillment_amount: number;
  /** Standard restock fee billed for the period, 0 when the add-on is off (0041). */
  restock_amount: number;
  /** BNP-handled delivery fees billed to the merchant for the period (0029). */
  delivery_amount: number;
  /** VAT on storage, fulfillment and restock (0052); 0 on earlier invoices. */
  vat_amount: number;
  total: number;
  /** 'pending' = Enterprise draft awaiting admin review before it's sent (0038). */
  status: "pending" | "unpaid" | "paid" | "void";
  /** Enterprise invoices carry their detail in invoice_lines rather than the fixed columns (0038). */
  itemized: boolean;
  issued_at: string;
  due_at: string;
  paid_at: string | null;
  paid_via: "wallet" | "paystack" | "admin" | null;
};

/** One line on an itemised (Enterprise) invoice — migration 0038. */
export type InvoiceLine = {
  id: string;
  invoice_id: string;
  kind: string;
  label: string;
  quantity: number | null;
  unit_rate: number | null;
  amount: number;
  /** 'auto' generated by the billing run; 'manual' added by admin. */
  source: "auto" | "manual";
  sort: number;
  created_at: string;
};

/** A merchant's per-client Enterprise rate card (migration 0038). null = quoted on consultation (TBC). */
export type EnterpriseRates = {
  partner_id: string;
  annual_subscription: number | null;
  storage_basis: "pallet" | "m3";
  storage_rate: number | null;
  month1_discount_pct: number;
  month1_done: boolean;
  pickpack_first: number | null;
  pickpack_additional: number | null;
  intake_tier_override: boolean;
  intake_flat: number | null;
  handling_container: number | null;
  kitting_enabled: boolean;
  kitting_simple: number | null;
  kitting_standard: number | null;
  kitting_complex: number | null;
  returns_enabled: boolean;
  returns_processing: number | null;
  returns_disposal: number | null;
  cod_enabled: boolean;
  cod_rate: number | null;
  special_projects_enabled: boolean;
  special_projects_hr: number | null;
  insurance_rate: number;
  updated_at: string;
};

/** Global Enterprise default rates (billing_settings, migration 0038): seed new cards and prefill the public calculator. */
export type EnterpriseDefaults = {
  ent_annual_subscription: number | null;
  ent_storage_pallet_rate: number | null;
  ent_storage_m3_rate: number | null;
  ent_pickpack_first: number | null;
  ent_pickpack_additional: number | null;
  ent_kitting_simple: number | null;
  ent_kitting_standard: number | null;
  ent_kitting_complex: number | null;
  ent_returns_processing: number | null;
  ent_returns_disposal: number | null;
  ent_cod_rate: number | null;
  ent_special_projects_hr: number | null;
  ent_insurance_rate: number;
  ent_intake_free_max: number;
  /** Intake (first shipment): fee bands for (free_max+1)–300, 301–500, 501–1,000, 1,001+. */
  ent_intake_b1: number | null;
  ent_intake_b2: number | null;
  ent_intake_b3: number | null;
  ent_intake_b4: number | null;
  /** Restock (subsequent shipments): fee bands for 1–200, 201–300, 301–500, 501–1,000, 1,001+. */
  ent_restock_b0: number | null;
  ent_restock_b1: number | null;
  ent_restock_b2: number | null;
  ent_restock_b3: number | null;
  ent_restock_b4: number | null;
  /** Container unload & floor setup, flat per qualifying shipment. */
  ent_handling_container: number | null;
};

export type BillingCharge = {
  id: string;
  partner_id: string;
  kind: "storage" | "insurance" | "fulfillment" | "adjustment" | "delivery";
  period: string | null;
  order_ref: string | null;
  basis: number | null;
  rate: number | null;
  amount: number;
  note: string | null;
  /**
   * Wallet-charge approval (0036). 'pending' = awaiting the merchant's approval;
   * 'applied' = approved and deducted; 'auto_applied' = deducted after the grace
   * window; 'cancelled' = voided. Older rows and per-order fees are 'applied'.
   */
  status: "pending" | "applied" | "auto_applied" | "cancelled";
  approved_at: string | null;
  /** When a pending charge auto-applies if not approved before then. */
  auto_apply_at: string | null;
  created_at: string;
};

export type InboundStatus = "announced" | "receiving" | "received" | "cancelled";

/** Stock a merchant is sending to a warehouse, received by scanning. */
export type InboundDelivery = {
  id: string;
  ref: string;
  partner_id: string;
  location: WarehouseLocation;
  status: InboundStatus;
  expected_on: string | null;
  note: string | null;
  /** False when the warehouse logged stock that arrived without notice. */
  announced: boolean;
  started_at: string | null;
  received_at: string | null;
  created_at: string;
};

export type InboundDeliveryLine = {
  id: string;
  delivery_id: string;
  product_id: string;
  expected_qty: number;
  received_qty: number;
};

/** What a scan function returns: big green, amber or red on the scan screen. */
export type ScanResult = {
  ok: boolean;
  tone: "success" | "warning" | "error";
  message: string;
  product_id?: string;
  received?: number;
  expected?: number;
  in_bin?: number;
  left?: number;
  /** Product name and variant, from putaway. */
  label?: string;
  /** Pick screen: units picked of the scanned line, and whether the order is done. */
  picked?: number;
  quantity?: number;
  complete?: boolean;
  /** Pick screen, when complete: the package label code. */
  package?: string;
  /** Returns screen: the order line and its good and damaged counts. */
  order_id?: string;
  returned?: number;
  damaged?: number;
  /**
   * Keep the quantity the operator typed instead of resetting it to 1 after
   * this scan. Used for scans that aren't a placement (e.g. switching the
   * current bin during putaway), so a pre-entered quantity survives.
   */
  retainQty?: boolean;
};

export type Order = {
  id: string;
  partner_id: string;
  order_ref: string;
  customer_name: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  /** Units scanned into the order on the pick screen. */
  picked_qty: number;
  /** Units scanned back in on the Returns screen, good and damaged. */
  returned_qty: number;
  returned_damaged_qty: number;
  delivered_at: string | null;
  unit_price: number;
  total: number;
  status: OrderStatus;
  location: WarehouseLocation;
  rider: OrderRider;
  channel: OrderChannel;
  payment_status: OrderPaymentStatus;
  /** When the order was marked paid, and the admin who did it (0053). */
  paid_at: string | null;
  paid_marked_by: string | null;
  payment_ref: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  delivery_address: string | null;
  notes: string | null;
  discount_type: OrderDiscountType | null;
  discount_value: number;
  discount_amount: number;
  vat_rate: number;
  vat_amount: number;
  delivery_fee: number;
  /**
   * Delivery options (migration 0029); null on older orders. Reserved methods
   * are bnp_dispatch / walk_in / own_rider; anything else is a carrier code
   * (gig, ups, or a custom logistics company from the carriers table, 0034).
   */
  delivery_method: "bnp_dispatch" | "walk_in" | "own_rider" | "gig" | "ups" | (string & {}) | null;
  delivery_zone: string | null;
  delivery_weight_kg: number | null;
  /** Who pays BNP for the delivery: merchant (on their bill) or customer (at checkout). */
  delivery_billed_to: "merchant" | "customer" | "none";
  tracking_number: string | null;
  pickup_at: string | null;
  dispatched_at: string | null;
  /** Where a dispatched parcel is on the road (migration 0031). */
  delivery_progress: "in_transit" | "failed" | null;
  delivery_progress_at: string | null;
  delivery_failed_attempts: number;
  delivery_failure_note: string | null;
  /** Order journey (migration 0051): the warehouse accepts or declines, then assigns a rider. */
  accepted_at: string | null;
  accepted_by: string | null;
  declined_at: string | null;
  declined_reason: string | null;
  rider_name: string | null;
  rider_phone: string | null;
  rider_assigned_at: string | null;
  /** Set when an admin created the order for the merchant (0032). */
  created_by: string | null;
  /** BNP Shop (marketplace) orders, migration 0033. */
  customer_id: string | null;
  checkout_ref: string | null;
  /** Set when the merchant's wallet was credited for this delivered line. */
  payout_at: string | null;
  payout_amount: number | null;
  payout_reversed_at: string | null;
  subtotal: number;
  placed_at: string;
  created_at: string;
  updated_at: string;
};

export type StorefrontPartner = {
  id: string;
  slug: string;
  business_name: string;
  category: string | null;
  charges_vat: boolean;
  logo_url: string | null;
  store_description: string | null;
  store_whatsapp: string | null;
  store_instagram: string | null;
};

export type StorefrontProduct = {
  id: string;
  partner_id: string;
  name: string;
  sku: string | null;
  category: string | null;
  sale_price: number;
  promo_price: number | null;
  vat: number;
  stock: number;
  location: WarehouseLocation;
  shipping_fee: number;
  pickup_enabled: boolean;
  image_url: string | null;
  description: string | null;
  variant: string | null;
  group_id: string | null;
};

export type DeliveryZone = {
  id: string;
  partner_id: string;
  name: string;
  fee: number;
};

export type WalletTransaction = {
  id: string;
  partner_id: string;
  type: WalletTxnType;
  amount: number;
  note: string | null;
  created_at: string;
};

export type ReturnClaim = {
  id: string;
  partner_id: string;
  return_ref: string;
  order_id: string | null;
  order_ref: string | null;
  product_name: string | null;
  reason: string;
  status: ReturnStatus;
  image_url: string | null;
  filed_at: string;
  /** What the claim is about (0054). */
  kind: ClaimKind;
  /** BNP's decision note, and when it was decided (0054). */
  decision_note: string | null;
  decided_at: string | null;
  decided_by: string | null;
};

export type ClaimKind = "damaged" | "missing" | "wrong_item" | "lost" | "other";

export const CLAIM_KINDS: { value: ClaimKind; label: string }[] = [
  { value: "damaged", label: "Item arrived damaged" },
  { value: "missing", label: "Item missing from the parcel" },
  { value: "wrong_item", label: "Wrong item sent" },
  { value: "lost", label: "Parcel lost" },
  { value: "other", label: "Something else" },
];

export type RewardEvent = {
  id: string;
  partner_id: string;
  type: string;
  amount: number;
  reason: string | null;
  created_at: string;
};

export type PartnerStatusLog = {
  id: string;
  partner_id: string;
  status: PartnerStatus;
  reason: string | null;
  changed_by: string | null;
  created_at: string;
};

export type StockEvent = {
  id: string;
  partner_id: string;
  product_id: string | null;
  product_name: string;
  quantity_added: number;
  created_at: string;
};

export type WalletTopupStatus = "pending" | "paid" | "failed";

export type WalletTopup = {
  id: string;
  partner_id: string;
  amount: number;
  reference: string;
  status: WalletTopupStatus;
  created_at: string;
};

export type WalletWithdrawalStatus = "pending" | "processing" | "success" | "failed";

export type WalletWithdrawal = {
  id: string;
  partner_id: string;
  amount: number;
  bank_account_name: string | null;
  bank_account_number: string | null;
  bank_code: string | null;
  status: WalletWithdrawalStatus;
  paystack_transfer_code: string | null;
  paystack_reference: string | null;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
};

export const LOCATIONS: WarehouseLocation[] = ["Abuja", "Lagos", "USA"];
export const ORDER_STATUSES: OrderStatus[] = [
  "Created",
  "Reserved",
  "Picking",
  "Packed",
  "Dispatched",
  "Delivered",
  "Returned",
  "Damaged",
  "Cancelled",
];
export const LOW_STOCK_THRESHOLD = 3;
export const STALE_DAYS_THRESHOLD = 30;
export const MILESTONE_TARGET = 30;
