// Per-courier numbers (shipments, COD, charges, net receivable) and reconciliation checks.
//
// Money rules (all in PKR):
//   COD amount        = courier's figure if known, else the Shopify order's current total (COD orders only)
//   COD collected     = COD amount of DELIVERED COD parcels
//   Shipping charge   = courier/CSV figure, else your default (not for cancelled shipments)
//   Return charge     = courier/CSV figure, else your default (RTO parcels only)
//   COD fee           = courier/CSV figure, else default % + flat (delivered COD parcels only)
//   Net receivable    = COD collected − shipping − return charges − COD fees
//   Outstanding       = Net receivable − amount the courier already paid you

import db from "../db.server";
import { courierName } from "../lib/couriers";
import { FINAL_STATUSES } from "../lib/status";
import { mapStatusText } from "./couriers/statusText";
import { getSettings } from "./couriers/accounts.server";

const IN_TRANSIT = new Set(["BOOKED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "UNKNOWN"]);
const RETURNED = new Set(["RETURN_IN_TRANSIT", "RETURNED_TO_SHIPPER"]);
const r2 = (n: number) => Math.round(n * 100) / 100;

export type CourierTotals = {
  code: string;
  name: string;
  shipments: number;
  delivered: number;
  inTransit: number;
  failed: number;
  returned: number;
  cancelled: number;
  deliveryRate: number; // delivered ÷ (delivered + returned)
  codCollected: number;
  shippingCharges: number;
  returnCharges: number;
  codFees: number;
  netReceivable: number;
  paid: number;
  outstanding: number;
  unpaidCodParcels: number;
  estimatedCharges: number; // shipments where a default rate was used
};

export type ReconIssue = {
  type: string;
  severity: "critical" | "warning" | "info";
  title: string;
  detail: string;
  orderLegacyId: string;
  orderName: string;
  courierCode: string;
  trackingNumber: string;
  amount: number | null;
};

export async function computeCourierReport(shop: string, from: Date, to: Date) {
  const [shipments, accounts, settings] = await Promise.all([
    db.shipment.findMany({
      where: { order: { shop }, bookedAt: { gte: from, lte: to } },
      select: {
        courierCode: true,
        trackingNumber: true,
        status: true,
        deliveredAt: true,
        lastEventAt: true,
        bookedAt: true,
        codAmount: true,
        shippingCharge: true,
        returnCharge: true,
        codFee: true,
        codPaid: true,
        codPaidAmount: true,
        courierPaymentStatus: true,
        order: {
          select: {
            legacyId: true,
            name: true,
            paymentType: true,
            total: true,
            currentTotal: true,
            refunded: true,
            cancelledAt: true,
            financialStatus: true,
          },
        },
      },
    }),
    db.courierAccount.findMany({ where: { shop } }),
    getSettings(shop),
  ]);

  const defaults = new Map(accounts.map((a) => [a.code, a]));
  const totals = new Map<string, CourierTotals>();
  const issues: ReconIssue[] = [];
  const dueBefore = Date.now() - settings.paymentDueDays * 86_400_000;

  for (const s of shipments) {
    const code = s.courierCode || "unknown";
    const t =
      totals.get(code) ??
      ({
        code,
        name: courierName(code),
        shipments: 0, delivered: 0, inTransit: 0, failed: 0, returned: 0, cancelled: 0, deliveryRate: 0,
        codCollected: 0, shippingCharges: 0, returnCharges: 0, codFees: 0, netReceivable: 0, paid: 0, outstanding: 0,
        unpaidCodParcels: 0, estimatedCharges: 0,
      } satisfies CourierTotals);
    totals.set(code, t);
    const def = defaults.get(code);
    const o = s.order;
    const isCod = o.paymentType === "COD";
    const expectedCod = isCod ? (o.currentTotal || (o.cancelledAt ? 0 : o.total)) : 0;
    const codAmount = s.codAmount ?? expectedCod;
    const delivered = s.status === "DELIVERED";
    const returned = RETURNED.has(s.status);
    const cancelled = s.status === "CANCELLED";

    t.shipments++;
    if (delivered) t.delivered++;
    else if (returned) t.returned++;
    else if (s.status === "DELIVERY_FAILED") t.failed++;
    else if (cancelled) t.cancelled++;
    else if (IN_TRANSIT.has(s.status)) t.inTransit++;

    // Charges
    let estimated = false;
    let shipping = 0;
    if (!cancelled) {
      if (s.shippingCharge !== null) shipping = s.shippingCharge;
      else if (def?.defaultShipping) {
        shipping = def.defaultShipping;
        estimated = true;
      }
    }
    let returnCharge = s.returnCharge ?? 0;
    if (returned && s.returnCharge === null && def?.defaultReturn) {
      returnCharge = def.defaultReturn;
      estimated = true;
    }
    let codFee = s.codFee ?? 0;
    if (delivered && isCod && s.codFee === null && (def?.codFeePercent || def?.codFeeFlat)) {
      codFee = (codAmount * (def.codFeePercent ?? 0)) / 100 + (def.codFeeFlat ?? 0);
      estimated = true;
    }
    if (estimated) t.estimatedCharges++;

    const collected = delivered && isCod ? codAmount : 0;
    t.codCollected += collected;
    t.shippingCharges += shipping;
    t.returnCharges += returnCharge;
    t.codFees += codFee;
    if (s.codPaid) t.paid += s.codPaidAmount ?? Math.max(0, collected - shipping - returnCharge - codFee);
    if (delivered && isCod && !s.codPaid) t.unpaidCodParcels++;

    // ---------- Reconciliation checks ----------
    const base = { orderLegacyId: o.legacyId, orderName: o.name, courierCode: code, trackingNumber: s.trackingNumber };
    const deliveredTime = (s.deliveredAt ?? s.lastEventAt)?.getTime() ?? null;

    if (delivered && isCod && !s.codPaid && deliveredTime !== null && deliveredTime < dueBefore) {
      issues.push({
        ...base, type: "DELIVERED_NOT_PAID", severity: "critical", amount: codAmount,
        title: "Delivered but not paid",
        detail: `Delivered ${Math.floor((Date.now() - deliveredTime) / 86_400_000)} days ago; the courier hasn't paid this COD yet.`,
      });
    }
    if (isCod && s.codAmount !== null && Math.abs(s.codAmount - expectedCod) > 1) {
      issues.push({
        ...base, type: "COD_AMOUNT_MISMATCH", severity: "critical", amount: r2(s.codAmount - expectedCod),
        title: "COD amount differs",
        detail: `Courier COD ${s.codAmount.toFixed(0)} vs Shopify ${expectedCod.toFixed(0)}.`,
      });
    }
    if (s.codPaid && !delivered) {
      issues.push({
        ...base, type: "PAID_NOT_DELIVERED", severity: "warning", amount: s.codPaidAmount,
        title: "Paid but not delivered",
        detail: `Courier payment recorded, but tracking says "${s.status}".`,
      });
    }
    if (s.courierPaymentStatus) {
      const courierSays = mapStatusText(s.courierPaymentStatus, s.courierPaymentStatus);
      if (FINAL_STATUSES.has(courierSays) && courierSays !== s.status) {
        issues.push({
          ...base, type: "STATUS_CONFLICT", severity: "warning", amount: null,
          title: "Courier records disagree",
          detail: `Payment system says "${s.courierPaymentStatus}", tracking says "${s.status}".`,
        });
      }
    }
    if (delivered && (o.cancelledAt || o.financialStatus === "REFUNDED")) {
      issues.push({
        ...base, type: "DELIVERED_BUT_CANCELLED", severity: "warning", amount: o.total,
        title: "Delivered, but cancelled/refunded in Shopify",
        detail: "The courier delivered this parcel, but the Shopify order is cancelled or fully refunded.",
      });
    }
    if (delivered && isCod && s.codPaid && ["PENDING", "AUTHORIZED", "PARTIALLY_PAID"].includes(o.financialStatus ?? "")) {
      issues.push({
        ...base, type: "SHOPIFY_NOT_MARKED_PAID", severity: "info", amount: codAmount,
        title: "Mark as paid in Shopify",
        detail: "Courier has paid this COD, but Shopify still shows payment pending.",
      });
    }
    if (returned && isCod && o.financialStatus === "PAID" && o.refunded === 0) {
      issues.push({
        ...base, type: "RTO_BUT_PAID", severity: "info", amount: o.total,
        title: "Returned, but Shopify shows paid",
        detail: "The parcel came back (RTO) but the Shopify order is marked paid. Cancel or adjust it in Shopify.",
      });
    }
  }

  const couriers = [...totals.values()]
    .map((t) => {
      const net = t.codCollected - t.shippingCharges - t.returnCharges - t.codFees;
      return {
        ...t,
        deliveryRate: t.delivered + t.returned > 0 ? (t.delivered / (t.delivered + t.returned)) * 100 : 0,
        codCollected: r2(t.codCollected),
        shippingCharges: r2(t.shippingCharges),
        returnCharges: r2(t.returnCharges),
        codFees: r2(t.codFees),
        netReceivable: r2(net),
        paid: r2(t.paid),
        outstanding: r2(net - t.paid),
      };
    })
    .sort((a, b) => b.shipments - a.shipments);

  const order = { critical: 0, warning: 1, info: 2 };
  issues.sort((a, b) => order[a.severity] - order[b.severity]);
  return { couriers, issues, paymentDueDays: settings.paymentDueDays };
}
