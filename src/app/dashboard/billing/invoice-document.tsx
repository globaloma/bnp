/* eslint-disable @next/next/no-img-element -- data-URL images that must print */
import { naira } from "@/lib/format";
import { company } from "@/lib/site-content";
import { RECEIPT_LOGO } from "@/lib/receipt-logo";
import { INVOICE_SIGNATURE } from "@/lib/invoice-signature";
import type { InvoiceStatement } from "@/lib/invoice-statement";

// The monthly fulfillment invoice, laid out like the invoice BNP sends
// merchants by hand: logo and gold stripe down the left, dark title bar,
// company / invoice-to blocks, the products delivered line by line, delivery
// and extra fees, monthly storage, a summary, then payment details and the
// signature. Print CSS hides the dashboard so "Download / Print" gives a
// clean page. Presentational only (no hooks) so it renders on the server.

const DARK = "bg-[#2b2a33] text-white";
const ORANGE = "bg-[#f39a1e] text-white";
const YELLOW = "bg-[#ffc20e] text-[#2b2a33]";

function monthName(period: string, opts: Intl.DateTimeFormatOptions = { month: "long", year: "numeric" }) {
  const [y, m] = period.slice(0, 7).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-NG", { ...opts, timeZone: "UTC" });
}

function dmy(value: string | Date) {
  return new Date(value).toLocaleDateString("en-GB", { timeZone: "Africa/Lagos" });
}

const STATUS: Record<InvoiceStatement["status"], { label: string; className: string }> = {
  draft: { label: "Running statement", className: "bg-white/15 text-white" },
  pending: { label: "Being prepared", className: "bg-white/15 text-white" },
  unpaid: { label: "Unpaid", className: "bg-[#e11d1d] text-white" },
  paid: { label: "Paid", className: "bg-[#16a34a] text-white" },
  void: { label: "Cancelled", className: "bg-white/15 text-white" },
};

export function InvoiceDocument({ statement }: { statement: InvoiceStatement }) {
  const s = statement;
  const status = STATUS[s.status];
  const pct = Math.round(s.fulfillment.rate * 100);
  const vatPct = Math.round(s.vat.rate * 1000) / 10;
  const bank = company.bankAccount;

  return (
    <div
      id="invoice-doc"
      className="mx-auto flex max-w-3xl overflow-hidden rounded-xl border border-stone bg-white text-[12px] text-[#2b2a33] [print-color-adjust:exact] [-webkit-print-color-adjust:exact]"
    >
      {/* Print rules: show only this document, hide dashboard chrome. */}
      <style>{`@media print{body *{visibility:hidden!important}#invoice-doc,#invoice-doc *{visibility:visible!important}#invoice-doc{position:absolute;left:0;top:0;width:100%;max-width:none;border:0;border-radius:0;margin:0}.no-print{display:none!important}}`}</style>

      {/* Logo and the gold stripe down the left. */}
      <aside className="flex w-20 shrink-0 flex-col sm:w-24">
        <div className="flex items-center justify-center bg-white p-2 pt-4">
          <img src={RECEIPT_LOGO.dataUrl} alt={company.name} className="w-16 sm:w-20" />
        </div>
        <div className="flex-1 bg-[#ffc20e]" />
      </aside>

      <div className="min-w-0 flex-1 px-4 pt-4 pb-6 sm:px-6">
        <div className={`flex items-center justify-between gap-3 px-4 py-5 ${DARK}`}>
          <span className="w-16" />
          <h1 className="text-center text-sm font-bold tracking-wide text-[#ffc20e]">FULFILMENT INVOICE</h1>
          <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${status.className}`}>
            {status.label}
          </span>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <BarLabel>COMPANY INFO</BarLabel>
            <div className="mt-1 leading-snug">
              <div className="uppercase">{company.name}</div>
              <div className="uppercase">{company.primaryHub.address}</div>
              <div>{company.phone}</div>
            </div>
          </div>
          <div>
            <BarLabel>INVOICE TO</BarLabel>
            <dl className="mt-1 grid grid-cols-[4.5rem_1fr] gap-x-2 leading-snug">
              <dt>Name:</dt>
              <dd className="font-semibold uppercase">{s.partner.businessName}</dd>
              {s.partner.email ? (
                <>
                  <dt>Email:</dt>
                  <dd className="break-all">{s.partner.email}</dd>
                </>
              ) : null}
              {s.partner.phone ? (
                <>
                  <dt>Contact:</dt>
                  <dd>{s.partner.phone}</dd>
                </>
              ) : null}
            </dl>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap justify-between gap-4">
          <div>
            <div className="font-semibold italic">Invoice No.</div>
            <div className="font-semibold">{s.number ?? (s.draft ? "Draft" : "—")}</div>
          </div>
          <div>
            <div className="font-semibold italic">Billing period</div>
            <div>{monthName(s.period)}</div>
          </div>
          <div>
            <div className="font-semibold italic">Date:</div>
            <div>{dmy(s.issuedAt ?? new Date())}</div>
          </div>
          {s.dueAt ? (
            <div>
              <div className="font-semibold italic">Due:</div>
              <div>{dmy(s.dueAt)}</div>
            </div>
          ) : null}
          {s.paidAt ? (
            <div>
              <div className="font-semibold italic">Paid:</div>
              <div>{dmy(s.paidAt)}</div>
            </div>
          ) : null}
        </div>

        {s.draft ? (
          <p className="mt-3 rounded-md bg-[#ffc20e]/15 px-3 py-2 text-[11px]">
            A running total for this month. It updates as orders are delivered and becomes your invoice at the start
            of next month.
          </p>
        ) : s.status === "pending" ? (
          <p className="mt-3 rounded-md bg-[#ffc20e]/15 px-3 py-2 text-[11px]">
            We&apos;re still preparing this invoice. The lines below may change before it&apos;s sent to you.
          </p>
        ) : null}

        {s.itemized ? (
          <ItemizedCharges statement={s} />
        ) : (
          <>
            {/* Products delivered */}
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[34rem] border-collapse">
                <thead>
                  <tr className={DARK}>
                    <Th className="w-8">NO</Th>
                    <Th>DATE</Th>
                    <Th>NAME</Th>
                    <Th>Description</Th>
                    <Th className="text-right">Unit price</Th>
                    <Th className="text-center">Unit</Th>
                    <Th className="text-right">Price</Th>
                  </tr>
                  <tr className={ORANGE}>
                    <Th>S/N</Th>
                    <Th>DATE</Th>
                    <Th>NAME</Th>
                    <Th colSpan={4}>PRODUCT DELIVERED</Th>
                  </tr>
                </thead>
                <tbody>
                  {s.fulfillment.lines.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="border-b border-stone px-2 py-2 text-center text-mist">
                        No products delivered this month
                      </td>
                    </tr>
                  ) : (
                    s.fulfillment.lines.map((l, i) => (
                      <tr key={i} className="border-b border-stone/70">
                        <Td>{i + 1}</Td>
                        <Td className="font-semibold whitespace-nowrap">{dmy(l.date)}</Td>
                        <Td className="font-semibold">{l.customer}</Td>
                        <Td>{l.product}</Td>
                        <Td className="text-right tabular-nums whitespace-nowrap">
                          {naira(l.quantity ? l.goodsValue / l.quantity : l.goodsValue)}
                        </Td>
                        <Td className="text-center tabular-nums">{l.quantity}</Td>
                        <Td className={`text-right tabular-nums whitespace-nowrap ${YELLOW}`}>{naira(l.goodsValue)}</Td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Delivery and extra fees */}
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[34rem] border-collapse">
                <thead>
                  <tr className={ORANGE}>
                    <Th colSpan={4}>DELIVERY/EXTRA FEES</Th>
                  </tr>
                  <tr className={ORANGE}>
                    <Th className="w-8" />
                    <Th>NAME</Th>
                    <Th>LOCATION</Th>
                    <Th className="text-right">AMOUNT</Th>
                  </tr>
                </thead>
                <tbody>
                  {s.delivery.lines.length === 0 && s.restock.amount <= 0 ? (
                    <tr>
                      <td colSpan={4} className="border-b border-stone px-2 py-1.5 text-center">
                        NO UNPAID DELIVERY
                      </td>
                    </tr>
                  ) : null}
                  {s.delivery.lines.map((l, i) => (
                    <tr key={i} className="border-b border-stone/70">
                      <Td>{i + 1}</Td>
                      <Td>
                        {l.customer} <span className="text-mist">· {l.orderRef}, {dmy(l.date)}</span>
                      </Td>
                      <Td>{l.zone ?? "—"}</Td>
                      <Td className={`text-right tabular-nums ${YELLOW}`}>{naira(l.fee)}</Td>
                    </tr>
                  ))}
                  {s.restock.amount > 0 ? (
                    <tr className="border-b border-stone/70">
                      <Td>{s.delivery.lines.length + 1}</Td>
                      <Td>
                        Restock fee{" "}
                        <span className="text-mist">
                          · {s.restock.shipments} shipment{s.restock.shipments === 1 ? "" : "s"} over{" "}
                          {s.restock.threshold} units
                        </span>
                      </Td>
                      <Td>Warehouse</Td>
                      <Td className={`text-right tabular-nums ${YELLOW}`}>{naira(s.restock.amount)}</Td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>

            {/* Monthly storage */}
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[34rem] border-collapse">
                <thead>
                  <tr className={ORANGE}>
                    <Th colSpan={5}>MONTHLY STORAGE</Th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-stone/70">
                    <Td className="w-8">1</Td>
                    <Td className="uppercase">{monthName(s.period, { month: "long" })}</Td>
                    <Td>
                      storage
                      <span className="text-mist">
                        {" "}
                        ·{" "}
                        {[
                          s.storage.crates ? `${s.storage.crates} crate${s.storage.crates === 1 ? "" : "s"}` : null,
                          s.storage.pallets ? `${s.storage.pallets} pallet${s.storage.pallets === 1 ? "" : "s"}` : null,
                        ]
                          .filter(Boolean)
                          .join(", ") || `${s.storage.sqm} m²`}
                      </span>
                    </Td>
                    <Td className="text-right tabular-nums">{naira(s.storage.amount)}</Td>
                    <Td className={`text-right tabular-nums ${YELLOW}`}>{naira(s.storage.amount)}</Td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Summary */}
            <div className="mt-5 flex justify-end">
              <dl className="w-full max-w-xs text-[12px]">
                <SummaryRow label={`${pct}% of item delivered`} value={s.fulfillment.amount} />
                <SummaryRow label="Delivery fee" value={s.delivery.amount} />
                <SummaryRow label="Storage" value={s.storage.amount} />
                {s.restock.amount > 0 ? <SummaryRow label="Restock" value={s.restock.amount} /> : null}
                <SummaryRow label={vatPct ? `Tax (VAT ${vatPct}%)` : "Tax"} value={s.vat.amount} />
                <SummaryRow label="Total" value={s.total} total />
              </dl>
            </div>
          </>
        )}

        {/* Payment details and signature */}
        <div className="mt-10 grid gap-6 sm:grid-cols-2 sm:items-end">
          <div className="leading-snug">
            {bank ? (
              <>
                <div>Make all payments to</div>
                <div>{bank.accountName}</div>
                <div>{bank.bankName} Bank</div>
                <div>Account No. {bank.accountNumber}</div>
              </>
            ) : null}
            <div className="mt-3 text-[10px] font-bold">
              <div>Tax information- {company.tax.entity}</div>
              <div>TIN- {company.tax.tin}</div>
            </div>
            <p className="mt-3 italic">Thank you for your Business!!</p>
          </div>
          <div className="sm:justify-self-end sm:text-left">
            <img
              src={INVOICE_SIGNATURE.dataUrl}
              alt={`${company.signatory.name}'s signature`}
              className="h-9 w-auto"
            />
            <div className="mt-1">{company.signatory.name}</div>
            <div>{company.signatory.title}</div>
            <div className="font-semibold italic">{company.name}</div>
          </div>
        </div>

        <p className="no-print mt-6 border-t border-stone pt-3 text-[11px] text-graphite">
          Pay from your BNP wallet (balance {naira(s.walletBalance)}) or by transfer to the account above. Invoices are
          due within 3 days of issue; unpaid invoices pause new orders and stock deliveries until settled.
        </p>
      </div>
    </div>
  );
}

/** Enterprise invoices: the agreed rate-card lines, in the same frame. */
function ItemizedCharges({ statement: s }: { statement: InvoiceStatement }) {
  return (
    <>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[30rem] border-collapse">
          <thead>
            <tr className={DARK}>
              <Th className="w-8">NO</Th>
              <Th>Service</Th>
              <Th className="text-center">Unit</Th>
              <Th className="text-right">Unit price</Th>
              <Th className="text-right">Price</Th>
            </tr>
          </thead>
          <tbody>
            {s.lines.length === 0 ? (
              <tr>
                <td colSpan={5} className="border-b border-stone px-2 py-2 text-center text-mist">
                  No charges this period
                </td>
              </tr>
            ) : (
              s.lines.map((l, i) => (
                <tr key={i} className="border-b border-stone/70">
                  <Td>{i + 1}</Td>
                  <Td>{l.label}</Td>
                  <Td className="text-center tabular-nums">{l.quantity ?? "—"}</Td>
                  <Td className="text-right tabular-nums">{l.unitRate === null ? "—" : naira(l.unitRate)}</Td>
                  <Td className={`text-right tabular-nums ${YELLOW}`}>{naira(l.amount)}</Td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="mt-5 flex justify-end">
        <dl className="w-full max-w-xs">
          {s.vat.amount > 0 ? <SummaryRow label="Tax (VAT)" value={s.vat.amount} /> : null}
          <SummaryRow label="Total" value={s.total} total />
        </dl>
      </div>
    </>
  );
}

function BarLabel({ children }: { children: React.ReactNode }) {
  return <div className={`px-2 py-0.5 text-[11px] italic text-[#ffc20e] underline ${DARK}`}>{children}</div>;
}

function Th({ children, className = "", colSpan }: { children?: React.ReactNode; className?: string; colSpan?: number }) {
  return (
    <th colSpan={colSpan} className={`px-2 py-1 text-left text-[11px] font-normal ${className}`}>
      {children}
    </th>
  );
}

function Td({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <td className={`px-2 py-1 align-top ${className}`}>{children}</td>;
}

function SummaryRow({ label, value, total = false }: { label: string; value: number; total?: boolean }) {
  return (
    <div className={`grid grid-cols-[1fr_auto] ${total ? "mt-0.5" : "mb-0.5"}`}>
      <dt className={`px-2 ${total ? "py-2 font-bold" : "py-0.5"} ${DARK}`}>{label}</dt>
      <dd className={`min-w-28 px-2 text-right tabular-nums ${total ? "py-2 text-[14px] font-bold" : "py-0.5"} ${YELLOW}`}>
        {naira(value)}
      </dd>
    </div>
  );
}
