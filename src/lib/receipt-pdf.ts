"use client";

import { jsPDF } from "jspdf";
import JsBarcode from "jsbarcode";
import type { Order } from "@/types/db";
import { formatDate } from "@/lib/format";
import { orderJourney } from "@/lib/order-journey";
import { company } from "@/lib/site-content";
import { RECEIPT_LOGO } from "@/lib/receipt-logo";
import { createClient } from "@/lib/supabase/client";
import { buildReceiptShareMessage, normalizeNigerianPhone } from "@/lib/receipt";

// The order receipt (invoice) PDF and how it's shared, used by merchants on
// their Orders page and by fulfillment centers on theirs. Runs in the
// browser: jsPDF draws the file client-side.

const GRAPHITE: [number, number, number] = [69, 85, 104];
const SUCCESS: [number, number, number] = [34, 160, 90];
const DESTRUCTIVE: [number, number, number] = [230, 20, 20];
// The invoice look: near-black text on a light grey page with grey rules.
const INK: [number, number, number] = [17, 17, 17];
const PAGE: [number, number, number] = [244, 244, 244];
const RULE: [number, number, number] = [200, 200, 200];

// jsPDF's built-in fonts only cover WinAnsi and have no Naira glyph - it
// renders as a broken box. "NGN" reads clearly on a printed/PDF receipt
// without pulling in a custom embedded font just for one character.
function nairaPdf(amount: number): string {
  return `NGN ${amount.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Shared receipt links stay valid for a year, long enough for any customer
// to come back to a receipt, without being permanent public URLs.
const RECEIPT_LINK_SECONDS = 60 * 60 * 24 * 365;

export function buildReceiptPdf({
  orderRef,
  lines,
  payUrl,
  merchantName,
}: {
  orderRef: string;
  lines: Order[];
  /** Adds a "Pay online" button for an unpaid storefront order. */
  payUrl?: string | null;
  /** Shown as "Sold by" when someone other than the merchant issues it. */
  merchantName?: string;
}): jsPDF {
  const first = lines[0];
  const subtotal = lines.reduce((sum, l) => sum + l.subtotal, 0);
  const discount = lines.reduce((sum, l) => sum + l.discount_amount, 0);
  const vat = lines.reduce((sum, l) => sum + l.vat_amount, 0);
  const delivery = lines.reduce((sum, l) => sum + l.delivery_fee, 0);
  const total = lines.reduce((sum, l) => sum + l.total, 0);

  const doc = new jsPDF();
  const left = 14;
  const right = 196;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeightAll = doc.internal.pageSize.getHeight();

  // Light grey page, as on the invoice BNP uses with customers.
  doc.setFillColor(...PAGE);
  doc.rect(0, 0, pageWidth, pageHeightAll, "F");

  // Logo on a white tile, company name and contact details beside it.
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(left, 9, 24, 24, 2, 2, "F");
  const logoHeight = 21;
  const logoWidth = (logoHeight * RECEIPT_LOGO.width) / RECEIPT_LOGO.height;
  doc.addImage(RECEIPT_LOGO.dataUrl, "JPEG", left + (24 - logoWidth) / 2, 10.5, logoWidth, logoHeight);

  const contactX = left + 30;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(...INK);
  doc.text(`${company.name} Centre`, contactX, 15);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...GRAPHITE);
  doc.text(company.website, contactX, 20.5);
  doc.text(company.email.toUpperCase(), contactX, 25);
  doc.text(company.phone, contactX, 29.5);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.setTextColor(...INK);
  doc.text("Invoice", right, 15, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...GRAPHITE);
  doc.text("Headquarters,", right, 20.5, { align: "right" });
  doc.text(company.primaryHub.address, right, 25, { align: "right" });
  doc.text(`Order number : #${orderRef}`, right, 31, { align: "right" });

  const canvas = document.createElement("canvas");
  JsBarcode(canvas, orderRef, { format: "CODE128", displayValue: false, height: 40, margin: 0 });
  const barcodeWidth = 40;
  const barcodeHeight = 9;
  doc.addImage(canvas.toDataURL("image/png"), "PNG", right - barcodeWidth, 33.5, barcodeWidth, barcodeHeight);

  doc.setDrawColor(...RULE);
  doc.line(left, 48, right, 48);

  // Shipped to | date and status | total to pay.
  let y = 55;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...GRAPHITE);
  doc.text("Shipped To:", left, y);
  doc.text(`Date Created:  ${formatDate(first.placed_at)}`, 80, y);
  doc.text("Total to Pay", right, y, { align: "right" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...INK);
  doc.text(first.customer_name, left, y + 5);
  let leftY = y + 10;
  if (first.customer_phone) {
    doc.text(first.customer_phone, left, leftY);
    leftY += 5;
  }
  if (first.delivery_address) {
    const addressLines = doc.splitTextToSize(first.delivery_address, 60);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...GRAPHITE);
    doc.text(addressLines, left, leftY);
    leftY += addressLines.length * 4;
  }
  if (merchantName) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...GRAPHITE);
    doc.text(`Sold by: ${merchantName}`, left, leftY);
    leftY += 4.5;
  }

  const statusText =
    first.payment_status === "paid" ? "Paid" : first.payment_status === "failed" ? "Payment failed" : "Unpaid";
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...GRAPHITE);
  doc.text("Status :", 80, y + 5);
  doc.setTextColor(...(first.payment_status === "paid" ? SUCCESS : DESTRUCTIVE));
  doc.text(statusText, 80 + doc.getTextWidth("Status :  "), y + 5);

  // Where the order is: Order placed, Accepted, Picked up, In transit, Delivered...
  const journey = orderJourney(lines);
  doc.setTextColor(...GRAPHITE);
  doc.text("Shipping :", 80, y + 10);
  doc.setTextColor(...INK);
  doc.text(journey.label, 80 + doc.getTextWidth("Shipping :  "), y + 10);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.setTextColor(...INK);
  doc.text(nairaPdf(total), right, y + 6.5, { align: "right" });

  let rightY = y + 10;
  if (payUrl && first.payment_status !== "paid") {
    const btnWidth = 24;
    const btnHeight = 7;
    doc.setFillColor(...INK);
    doc.roundedRect(right - btnWidth, rightY, btnWidth, btnHeight, 1.5, 1.5, "F");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text("Pay online", right - btnWidth / 2, rightY + 4.7, { align: "center" });
    doc.link(right - btnWidth, rightY, btnWidth, btnHeight, { url: payUrl });
    rightY += btnHeight + 2;
  }

  y = Math.max(leftY, rightY, y + 14) + 3;
  doc.setDrawColor(...RULE);
  doc.line(left, y, right, y);
  y += 7;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(...GRAPHITE);
  doc.text("ITEM DETAIL", left + 1, y);
  doc.text("QTY", 118, y);
  doc.text("RATE", 160, y, { align: "right" });
  doc.text("AMOUNT", right - 1, y, { align: "right" });
  y += 3.5;
  doc.setDrawColor(...RULE);
  doc.line(left, y, right, y);
  y += 9;

  for (const line of lines) {
    const nameLines = doc.splitTextToSize(line.product_name, 96);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...INK);
    doc.text(nameLines, left + 1, y);
    doc.text(String(line.quantity), 118, y);
    doc.text(nairaPdf(line.unit_price), 160, y, { align: "right" });
    doc.text(nairaPdf(line.subtotal), right - 1, y, { align: "right" });
    y += Math.max(nameLines.length, 1) * 5 + 8;
  }

  y -= 4;
  doc.setDrawColor(...RULE);
  doc.line(left, y, right, y);
  y += 8;

  const totalsRow = (label: string, value: string) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...INK);
    doc.text(label, 127, y);
    doc.text(value, right - 1, y, { align: "right" });
    y += 8.5;
  };

  totalsRow("Subtotal", nairaPdf(subtotal));
  if (discount > 0) totalsRow("Discount", `-${nairaPdf(discount)}`);
  if (vat > 0) totalsRow(`Tax : VAT (${first.vat_rate}%)`, nairaPdf(vat));
  if (delivery > 0) totalsRow("Shipping Fee", nairaPdf(delivery));
  doc.setDrawColor(...RULE);
  doc.line(126, y - 4, right, y - 4);
  y += 3;
  totalsRow("Total", nairaPdf(total));
  y -= 2;
  doc.line(left, y, right, y);
  y += 7;

  const pageHeight = pageHeightAll;
  if (company.bankAccount && y + 20 < pageHeight - 24) {
    const bank = company.bankAccount;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...INK);
    doc.text("Pay with bank transfer:", left, y);
    doc.setTextColor(...GRAPHITE);
    const rows: [string, string][] = [
      ["Bank:", bank.bankName],
      ["Acc. No:", bank.accountNumber],
      ["Acc. Name:", bank.accountName],
    ];
    rows.forEach(([label, value], i) => {
      doc.text(label, left, y + 5.5 + i * 5);
      doc.text(value, left + 20, y + 5.5 + i * 5);
    });
  }

  doc.setDrawColor(...RULE);
  doc.line(left, pageHeight - 22, right, pageHeight - 22);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...INK);
  doc.text("Thank you for doing business with us", 105, pageHeight - 16, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...GRAPHITE);
  doc.text(company.website, 105, pageHeight - 11, { align: "center" });
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(...INK);
  doc.text("Page 1", 105, pageHeight - 6, { align: "center" });

  return doc;
}

/**
 * Sends the receipt PDF on WhatsApp.
 *
 * On phones the PDF file itself goes through the share sheet, so it arrives
 * as a document in the chat. On computers WhatsApp has no way for a website
 * to attach a file, so the PDF is downloaded and the customer's chat opens
 * with a short message, ready for the downloaded file to be dragged in. The
 * message also carries a private link to the PDF (uploaded to the sender's
 * own folder in the receipts bucket) in case the file isn't added.
 *
 * Must be called straight from a click: the WhatsApp tab is opened before
 * any await so the browser doesn't block it as a popup.
 */
export async function shareReceiptOnWhatsApp({
  orderRef,
  lines,
  makePdf,
}: {
  orderRef: string;
  lines: Order[];
  makePdf: () => Promise<jsPDF> | jsPDF;
}): Promise<"shared" | "downloaded" | "cancelled"> {
  const first = lines[0];
  const isPhone = window.matchMedia("(pointer: coarse)").matches;
  const popup = isPhone ? null : window.open("", "_blank");
  try {
    const doc = await makePdf();
    const blob = doc.output("blob");
    const file = new File([blob], `${orderRef}.pdf`, { type: "application/pdf" });

    if (isPhone && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({
          files: [file],
          title: `Your receipt ${orderRef}`,
          text: buildReceiptShareMessage(orderRef, lines),
        });
        return "shared";
      } catch (err) {
        // Closing the share sheet without picking an app isn't an error.
        if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
        // NotAllowedError means building the PDF took long enough that the
        // browser no longer counts this as a tap; fall back to a link.
        if (!(err instanceof DOMException && err.name === "NotAllowedError")) throw err;
      }
    }

    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw new Error("Your session expired, sign in again.");

    // Storage rules only allow writing into your own folder.
    const path = `${user.id}/${orderRef}-${crypto.randomUUID()}.pdf`;
    const { error: uploadError } = await supabase.storage
      .from("receipts")
      .upload(path, blob, { contentType: "application/pdf" });
    if (uploadError) throw uploadError;

    const { data: signed, error: signError } = await supabase.storage
      .from("receipts")
      .createSignedUrl(path, RECEIPT_LINK_SECONDS);
    if (signError || !signed) throw signError ?? new Error("Could not create the receipt link");

    if (!isPhone) doc.save(`${orderRef}.pdf`);

    const message = buildReceiptShareMessage(orderRef, lines, signed.signedUrl);
    const phone = normalizeNigerianPhone(first.customer_phone);
    const url = `https://wa.me/${phone ?? ""}?text=${encodeURIComponent(message)}`;
    if (popup) popup.location.replace(url);
    else window.open(url, "_blank");
    return isPhone ? "shared" : "downloaded";
  } catch (err) {
    popup?.close();
    throw err;
  }
}
