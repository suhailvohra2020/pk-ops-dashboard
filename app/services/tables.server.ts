// Filters for the Orders, Shipments, Refunds and Returns tables, shared by each page AND its CSV export,
// so an export always contains exactly the rows the page shows (all pages, not just the current one).

import type { Prisma } from "@prisma/client";
import db from "../db.server";
import { containsText } from "./search.server";
import { PAYMENT_TYPES, paymentMeta } from "../lib/payments";
import { courierName } from "../lib/couriers";
import { statusMeta } from "../lib/status";
import { reasonLabel } from "../lib/reasons";
import { dateRangeFromParams, pkDayEnd, pkDayStart } from "../lib/format";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// ---------- Orders ----------
export function ordersFilter(shop: string, sp: URLSearchParams) {
  const filters = {
    q: (sp.get("q") ?? "").trim(),
    from: sp.get("from") ?? "",
    to: sp.get("to") ?? "",
    courier: sp.get("courier") ?? "",
    status: sp.get("status") ?? "",
    payment: sp.get("payment") ?? "",
    city: sp.get("city") ?? "",
  };
  const and: Prisma.OrderWhereInput[] = [{ shop }];
  if (DAY_RE.test(filters.from)) and.push({ createdAt: { gte: pkDayStart(filters.from) } });
  if (DAY_RE.test(filters.to)) and.push({ createdAt: { lte: pkDayEnd(filters.to) } });
  if (filters.courier === "none") and.push({ courierCode: null });
  else if (filters.courier) and.push({ courierCode: filters.courier });
  if (filters.status) and.push({ deliveryStatus: filters.status });
  if (PAYMENT_TYPES.some((p) => p.value === filters.payment)) and.push({ paymentType: filters.payment });
  if (filters.city) and.push({ city: filters.city });
  if (filters.q) {
    const q = filters.q;
    const digits = q.replace(/\D/g, "");
    const or: Prisma.OrderWhereInput[] = [
      { name: containsText(q) },
      { trackingNumber: containsText(q) },
      { shipments: { some: { trackingNumber: containsText(q) } } },
      { customerName: containsText(q) },
    ];
    if (digits.length >= 1 && digits.length <= 9) or.push({ orderNumber: Number(digits) });
    if (digits.length >= 7) or.push({ phoneDigits: { contains: digits.slice(-10) } });
    and.push({ OR: or });
  }
  return { filters, where: { AND: and } as Prisma.OrderWhereInput };
}

// ---------- Shipments ----------
export function shipmentsFilter(shop: string, sp: URLSearchParams) {
  const filters = {
    view: sp.get("view") ?? "stuck", // stuck | active | all
    courier: sp.get("courier") ?? "",
    status: sp.get("status") ?? "",
    q: (sp.get("q") ?? "").trim(),
  };
  const and: Prisma.ShipmentWhereInput[] = [{ order: { shop } }];
  if (filters.view === "stuck") and.push({ isStuck: true });
  if (filters.view === "active") and.push({ status: { notIn: ["DELIVERED", "RETURNED_TO_SHIPPER", "CANCELLED"] } });
  if (filters.courier) and.push({ courierCode: filters.courier });
  if (filters.status) and.push({ status: filters.status });
  if (filters.q) and.push({ OR: [{ trackingNumber: containsText(filters.q) }, { order: { name: containsText(filters.q) } }] });
  return { filters, where: { AND: and } as Prisma.ShipmentWhereInput };
}

// ---------- Refunds ----------
export function refundsFilter(shop: string, sp: URLSearchParams) {
  const range = dateRangeFromParams(sp, 30);
  const category = sp.get("category") ?? "";
  const q = (sp.get("q") ?? "").trim();
  const inRange: Prisma.RefundWhereInput = { order: { shop }, createdAt: { gte: range.gte, lte: range.lte } };
  const and: Prisma.RefundWhereInput[] = [inRange];
  if (category === "none") and.push({ reasonCategory: null });
  else if (category) and.push({ reasonCategory: category });
  if (q) and.push({ order: { name: containsText(q) } });
  return { range, category, q, inRange, where: { AND: and } as Prisma.RefundWhereInput };
}

// ---------- Returns ----------
export function returnsFilter(shop: string, sp: URLSearchParams) {
  const range = dateRangeFromParams(sp, 90);
  const source = sp.get("source") ?? "";
  const pending = sp.get("pending") === "1";
  const inRange: Prisma.ReturnWhereInput = { order: { shop }, startedAt: { gte: range.gte, lte: range.lte } };
  const and: Prisma.ReturnWhereInput[] = [inRange];
  if (source) and.push({ source });
  if (pending) and.push({ source: "COURIER_RTO", receivedBack: false });
  return { range, source, pending, inRange, where: { AND: and } as Prisma.ReturnWhereInput };
}

// ---------- CSV rows for export (max 50,000 rows) ----------
const MAX_ROWS = 50_000;
const iso = (d: Date | null | undefined) => (d ? d.toISOString().replace("T", " ").slice(0, 16) + " UTC" : "");

export async function exportRows(table: string, shop: string, sp: URLSearchParams): Promise<{ name: string; rows: Record<string, unknown>[] } | null> {
  if (table === "orders") {
    const { where } = ordersFilter(shop, sp);
    const orders = await db.order.findMany({ where, orderBy: { createdAt: "desc" }, take: MAX_ROWS, include: { lineItems: { select: { title: true, variantTitle: true, quantity: true } } } });
    return {
      name: "orders",
      rows: orders.map((o) => ({
        Order: o.name,
        Date: iso(o.createdAt),
        Customer: o.customerName,
        Phone: o.phone,
        City: o.city,
        Payment: paymentMeta(o.paymentType).label,
        "Financial status": o.financialStatus,
        "Fulfillment status": o.fulfillmentStatus,
        Courier: o.courierCode ? courierName(o.courierCode) : "",
        "Tracking #": o.trackingNumber,
        "Delivery status": statusMeta(o.deliveryStatus).label,
        Items: o.lineItems.map((li) => `${li.quantity}x ${li.title}${li.variantTitle ? ` - ${li.variantTitle}` : ""}`).join("; "),
        Subtotal: o.subtotal,
        Discounts: o.discounts,
        "Shipping charged": o.shippingCharged,
        Total: o.total,
        Refunded: o.refunded,
        Cancelled: o.cancelledAt ? iso(o.cancelledAt) : "",
        "Cancel reason": o.cancelReason,
        Note: o.note,
      })),
    };
  }
  if (table === "shipments") {
    const { where } = shipmentsFilter(shop, sp);
    const list = await db.shipment.findMany({ where, orderBy: { bookedAt: "desc" }, take: MAX_ROWS, include: { order: { select: { name: true, city: true, paymentType: true, total: true } } } });
    return {
      name: "shipments",
      rows: list.map((s) => ({
        Order: s.order.name,
        Courier: courierName(s.courierCode),
        "Tracking #": s.trackingNumber,
        Status: statusMeta(s.status).label,
        "Courier says": s.rawStatus,
        Stuck: s.isStuck ? "Yes" : "",
        Booked: iso(s.bookedAt),
        Delivered: iso(s.deliveredAt),
        "Last update": iso(s.lastEventAt),
        City: s.order.city,
        Payment: paymentMeta(s.order.paymentType).label,
        "COD amount": s.codAmount ?? (s.order.paymentType === "COD" ? s.order.total : null),
        "Shipping charge": s.shippingCharge,
        "Return charge": s.returnCharge,
        "COD paid to you": s.codPaid ? "Yes" : "No",
        "Paid amount": s.codPaidAmount,
        "Paid on": iso(s.codPaidAt),
        "Payment ref": s.paymentRef,
      })),
    };
  }
  if (table === "refunds") {
    const { where } = refundsFilter(shop, sp);
    const list = await db.refund.findMany({ where, orderBy: { createdAt: "desc" }, take: MAX_ROWS, include: { lineItems: true, order: { select: { name: true, paymentType: true, cancelReason: true } } } });
    return {
      name: "refunds",
      rows: list.map((r) => ({
        Order: r.order.name,
        "Refund date": iso(r.createdAt),
        Amount: r.amount,
        Payment: paymentMeta(r.order.paymentType).label,
        "Items refunded": r.lineItems.map((li) => `${li.quantity}x ${li.title}${li.restocked ? " (restocked)" : ""}`).join("; "),
        "Reason category": reasonLabel(r.reasonCategory),
        Reason: r.reasonText ?? r.note,
        "Reason source": r.reasonSource === "MANUAL" ? "Edited by you" : r.reasonSource === "AUTO" ? "Automatic" : "",
        "Shopify refund note": r.note,
        "Order cancel reason": r.order.cancelReason,
      })),
    };
  }
  if (table === "returns") {
    const { where } = returnsFilter(shop, sp);
    const list = await db.return.findMany({ where, orderBy: { startedAt: "desc" }, take: MAX_ROWS, include: { order: { select: { name: true, paymentType: true, total: true } }, shipment: { select: { courierCode: true, trackingNumber: true, returnCharge: true } } } });
    return {
      name: "returns",
      rows: list.map((r) => ({
        Order: r.order.name,
        Type: r.source === "SHOPIFY" ? "Customer return" : "Courier RTO",
        Courier: r.shipment ? courierName(r.shipment.courierCode) : "",
        "Tracking #": r.shipment?.trackingNumber ?? "",
        Status: r.source === "SHOPIFY" ? r.status : statusMeta(r.status).label,
        Started: iso(r.startedAt),
        "Returned on": iso(r.closedAt),
        Reason: r.reason,
        Note: r.reasonNote,
        "Return charge": r.shipment?.returnCharge ?? null,
        Items: (JSON.parse(r.items ?? "[]") as { title: string; quantity: number }[]).map((i) => `${i.quantity}x ${i.title}`).join("; "),
        "Received back": r.source === "COURIER_RTO" ? (r.receivedBack ? "Yes" : "No") : "",
        Restocked: r.source === "COURIER_RTO" ? (r.restockedManual ? "Yes" : "No") : "",
        Payment: paymentMeta(r.order.paymentType).label,
        "Order total": r.order.total,
      })),
    };
  }
  return null;
}

/** CSV with Excel-safe text (no formula injection) and a BOM so Excel reads Urdu/UTF-8 correctly. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "﻿";
  const headers = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + [headers.map(esc).join(","), ...rows.map((r) => headers.map((h) => esc(r[h])).join(","))].join("\r\n");
}
