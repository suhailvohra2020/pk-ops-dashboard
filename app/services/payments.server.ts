// COD payments + courier charges from courier APIs (TCS Payment Status, PostEx track/payment-status).
// Settlement CSV imports (settlementCsv.server.ts) write the same fields and take priority.

import db from "../db.server";
import { ADAPTERS, getAdapter } from "./couriers/registry.server";
import { getCourierAccount } from "./couriers/accounts.server";
import { CourierError, type PaymentInfo } from "./couriers/types";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PAYMENT_STATUSES = ["DELIVERED", "RETURN_IN_TRANSIT", "RETURNED_TO_SHIPPER"];

async function applyPayment(shipmentId: string, info: PaymentInfo | null) {
  const s = await db.shipment.findUnique({ where: { id: shipmentId } });
  if (!s) return;
  if (!info) {
    await db.shipment.update({ where: { id: s.id }, data: { lastPaymentCheckAt: new Date() } });
    return;
  }
  // A settlement CSV you imported is the final word: the API only fills gaps.
  const fromCsv = s.chargeSource === "CSV";
  const pick = <T,>(apiValue: T | null, current: T | null): T | null =>
    apiValue === null ? current : fromCsv && current !== null ? current : apiValue;

  const gotCharges = info.shippingCharge !== null || info.returnCharge !== null || info.codFee !== null;
  await db.shipment.update({
    where: { id: s.id },
    data: {
      codAmount: pick(info.codAmount, s.codAmount),
      shippingCharge: pick(info.shippingCharge, s.shippingCharge),
      returnCharge: pick(info.returnCharge, s.returnCharge),
      codFee: pick(info.codFee, s.codFee),
      codPaid: s.codPaid || info.paid,
      codPaidAmount: pick(info.paidAmount, s.codPaidAmount),
      codPaidAt: pick(info.paidAt, s.codPaidAt),
      paymentRef: pick(info.paymentRef, s.paymentRef),
      courierPaymentStatus: info.courierStatus ?? s.courierPaymentStatus,
      chargeSource: fromCsv ? "CSV" : gotCharges || info.paid ? "API" : s.chargeSource,
      lastPaymentCheckAt: new Date(),
    },
  });
}

/** Check payments for parcels that are delivered/returned and not fully known yet. */
export async function refreshDuePayments(
  shop: string,
  opts: { limit?: number; minAgeHours?: number; windowDays?: number } = {},
): Promise<{ checked: number; updated: number; failed: number; unsupported: string[] }> {
  const limit = opts.limit ?? 200;
  const checkedBefore = new Date(Date.now() - (opts.minAgeHours ?? 12) * 3_600_000);
  const bookedAfter = new Date(Date.now() - (opts.windowDays ?? 120) * 86_400_000);
  let checked = 0;
  let updated = 0;
  let failed = 0;
  const unsupported: string[] = [];

  for (const adapter of Object.values(ADAPTERS)) {
    if (!adapter.getPayment) {
      unsupported.push(adapter.name);
      continue;
    }
    const { enabled, creds } = await getCourierAccount(shop, adapter.code);
    if (!enabled) continue;

    const due = await db.shipment.findMany({
      where: {
        order: { shop },
        courierCode: adapter.code,
        status: { in: PAYMENT_STATUSES },
        bookedAt: { gte: bookedAfter },
        OR: [{ codPaid: false }, { shippingCharge: null }],
        AND: [{ OR: [{ lastPaymentCheckAt: null }, { lastPaymentCheckAt: { lt: checkedBefore } }] }],
      },
      orderBy: { lastPaymentCheckAt: "asc" },
      take: limit,
      select: { id: true, trackingNumber: true },
    });

    const gapMs = Math.ceil(1000 / adapter.maxRequestsPerSecond) * 2; // payment calls may be 2 requests
    let consecutiveFailures = 0;
    for (const s of due) {
      checked++;
      try {
        const info = await adapter.getPayment(s.trackingNumber, creds);
        await applyPayment(s.id, info);
        if (info) updated++;
        consecutiveFailures = 0;
      } catch (err) {
        failed++;
        consecutiveFailures++;
        if (!(err instanceof CourierError)) console.error("[payments]", err);
        await db.shipment.update({ where: { id: s.id }, data: { lastPaymentCheckAt: new Date() } });
        if (consecutiveFailures >= 5) {
          console.warn(`[payments] ${adapter.name}: 5 failures in a row, stopping this run (${err instanceof Error ? err.message : err})`);
          break;
        }
      }
      await sleep(gapMs);
    }
  }
  return { checked, updated, failed, unsupported };
}

/** Check one parcel now (Test button / order page). */
export async function refreshShipmentPayment(shop: string, shipmentId: string): Promise<{ ok: boolean; message: string }> {
  const s = await db.shipment.findFirst({ where: { id: shipmentId, order: { shop } } });
  if (!s) return { ok: false, message: "Shipment not found" };
  const adapter = getAdapter(s.courierCode);
  if (!adapter?.getPayment) return { ok: false, message: "Payment status isn't available for this courier." };
  const { enabled, creds } = await getCourierAccount(shop, adapter.code);
  if (!enabled) return { ok: false, message: `${adapter.name} is not enabled in Settings.` };
  try {
    const info = await adapter.getPayment(s.trackingNumber, creds);
    await applyPayment(s.id, info);
    if (!info) return { ok: true, message: `${adapter.name} has no payment record for this parcel yet` };
    return { ok: true, message: info.paid ? `Paid${info.paidAmount ? ` ${info.paidAmount}` : ""}` : "Not paid yet" };
  } catch (err) {
    return { ok: false, message: err instanceof CourierError ? err.message : "Unexpected error (see server log)" };
  }
}
