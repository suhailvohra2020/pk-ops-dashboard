// Courier tracking: fetch status from the courier, save the history, flag stuck shipments.

import type { Prisma } from "@prisma/client";
import db from "../db.server";
import { FINAL_STATUSES } from "../lib/status";
import { getAdapter, ADAPTERS } from "./couriers/registry.server";
import { getCourierAccount, getSettings } from "./couriers/accounts.server";
import { CourierError, type TrackingResult } from "./couriers/types";
import { refreshOrderDeliveryFields } from "./shopify/orderSync.server";
import { syncRtoReturns } from "./returns.server";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FINAL = [...FINAL_STATUSES];

/** Save a courier result onto a shipment (status, history, order's delivery status). */
async function applyResult(shipmentId: string, result: TrackingResult) {
  await db.$transaction(async (tx: Prisma.TransactionClient) => {
    const s = await tx.shipment.findUnique({
      where: { id: shipmentId },
      include: { events: { select: { at: true, rawStatus: true } } },
    });
    if (!s) return;

    if (!result.found) {
      await tx.shipment.update({
        where: { id: s.id },
        data: { lastCheckedAt: new Date(), lastError: result.rawStatus ?? "Not found at courier yet" },
      });
      return;
    }

    // Add only events we don't have yet.
    const seen = new Set(s.events.map((e) => `${e.at.toISOString()}|${e.rawStatus}`));
    // Undated events (e.g. PostEx): compare how many times each status text appears.
    const storedCount = new Map<string, number>();
    for (const e of s.events) storedCount.set(e.rawStatus, (storedCount.get(e.rawStatus) ?? 0) + 1);
    const resultCount = new Map<string, number>();

    const now = Date.now();
    let newestAt: Date | null = null;
    let addedUndated = 0;
    // Oldest first, so undated events get increasing "first seen" times.
    for (const e of [...result.events].reverse()) {
      let at = e.at;
      if (at) {
        const key = `${at.toISOString()}|${e.rawStatus}`;
        if (seen.has(key)) continue;
        seen.add(key);
      } else {
        const n = (resultCount.get(e.rawStatus) ?? 0) + 1;
        resultCount.set(e.rawStatus, n);
        if (n <= (storedCount.get(e.rawStatus) ?? 0)) continue; // already stored
        at = new Date(now + addedUndated++); // first time we see it
      }
      if (!newestAt || at > newestAt) newestAt = at;
      await tx.shipmentEvent.create({
        data: {
          shipmentId: s.id,
          at,
          status: e.status,
          rawStatus: e.rawStatus,
          location: e.location ?? null,
          reason: e.reason ?? null,
        },
      });
    }

    const statusChanged = result.status !== s.status || result.rawStatus !== s.rawStatus;
    let lastEventAt = s.lastEventAt;
    if (newestAt && (!lastEventAt || newestAt > lastEventAt)) lastEventAt = newestAt;
    if (!lastEventAt && statusChanged) lastEventAt = new Date();
    await tx.shipment.update({
      where: { id: s.id },
      data: {
        status: result.status,
        rawStatus: result.rawStatus,
        statusSource: "COURIER",
        deliveredAt: result.deliveredAt ?? s.deliveredAt ?? (result.status === "DELIVERED" ? (lastEventAt ?? new Date()) : null),
        lastEventAt,
        lastCheckedAt: new Date(),
        lastError: null,
      },
    });
    await refreshOrderDeliveryFields(tx, s.orderId);
  });
}

/** Refresh one shipment now (used by the "Refresh tracking" buttons). */
export async function refreshShipment(shop: string, shipmentId: string): Promise<{ ok: boolean; message: string }> {
  const s = await db.shipment.findFirst({ where: { id: shipmentId, order: { shop } } });
  if (!s) return { ok: false, message: "Shipment not found" };
  const adapter = getAdapter(s.courierCode);
  if (!adapter) return { ok: false, message: `Live tracking isn't available for this courier (${s.courierCode}) yet.` };
  const { enabled, creds } = await getCourierAccount(shop, adapter.code);
  if (!enabled) return { ok: false, message: `${adapter.name} is not enabled. Add credentials in Settings.` };

  try {
    const result = await adapter.getTracking(s.trackingNumber, creds);
    await applyResult(s.id, result);
    await markStuckShipments(shop);
    await syncRtoReturns(shop);
    return { ok: true, message: result.found ? `Status: ${result.rawStatus ?? result.status}` : "Not found at courier yet" };
  } catch (err) {
    const message = err instanceof CourierError ? err.message : "Unexpected error while tracking (see server log)";
    if (!(err instanceof CourierError)) console.error("[tracking]", err);
    await db.shipment.update({ where: { id: s.id }, data: { lastCheckedAt: new Date(), lastError: message } });
    return { ok: false, message };
  }
}

/**
 * Refresh shipments that are not finished, were booked recently, and haven't been checked for `minAgeMinutes`.
 * Oldest-checked first. Called by the scheduled job and the "Refresh tracking" button.
 */
export async function refreshDueTracking(
  shop: string,
  opts: { limit?: number; minAgeMinutes?: number } = {},
): Promise<{ checked: number; updated: number; failed: number; skippedCouriers: string[] }> {
  const limit = opts.limit ?? 200;
  const minAge = opts.minAgeMinutes ?? 120;
  const settings = await getSettings(shop);
  const bookedAfter = new Date(Date.now() - settings.trackingWindowDays * 86_400_000);
  const checkedBefore = new Date(Date.now() - minAge * 60_000);

  let checked = 0;
  let updated = 0;
  let failed = 0;
  const skippedCouriers: string[] = [];

  for (const adapter of Object.values(ADAPTERS)) {
    const { enabled, creds } = await getCourierAccount(shop, adapter.code);
    if (!enabled) {
      skippedCouriers.push(adapter.name);
      continue;
    }
    const due = await db.shipment.findMany({
      where: {
        order: { shop },
        courierCode: adapter.code,
        status: { notIn: FINAL },
        OR: [{ bookedAt: { gte: bookedAfter } }, { bookedAt: null }],
        AND: [{ OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: checkedBefore } }] }],
      },
      orderBy: { lastCheckedAt: "asc" },
      take: limit,
      select: { id: true, trackingNumber: true },
    });

    const gapMs = Math.ceil(1000 / adapter.maxRequestsPerSecond);
    let consecutiveFailures = 0;
    for (const s of due) {
      checked++;
      try {
        const result = await adapter.getTracking(s.trackingNumber, creds);
        await applyResult(s.id, result);
        if (result.found) updated++;
        consecutiveFailures = 0;
      } catch (err) {
        failed++;
        consecutiveFailures++;
        const message = err instanceof CourierError ? err.message : "Unexpected error while tracking";
        if (!(err instanceof CourierError)) console.error("[tracking]", err);
        await db.shipment.update({ where: { id: s.id }, data: { lastCheckedAt: new Date(), lastError: message } });
        // If the courier API is down or credentials are wrong, stop instead of hammering it.
        if (consecutiveFailures >= 5) {
          console.warn(`[tracking] ${adapter.name}: 5 failures in a row, stopping this run`);
          break;
        }
      }
      await sleep(gapMs);
    }
  }

  await markStuckShipments(shop);
  await syncRtoReturns(shop);
  return { checked, updated, failed, skippedCouriers };
}

/** Stuck = not finished and no courier update for `stuckDays` (counted from booking if no updates yet). */
export async function markStuckShipments(shop: string) {
  const settings = await getSettings(shop);
  const cutoff = new Date(Date.now() - settings.stuckDays * 86_400_000);
  const bookedAfter = new Date(Date.now() - settings.trackingWindowDays * 86_400_000);

  await db.shipment.updateMany({ where: { order: { shop }, isStuck: true }, data: { isStuck: false } });
  await db.shipment.updateMany({
    where: {
      order: { shop },
      status: { notIn: FINAL },
      bookedAt: { gte: bookedAfter },
      OR: [{ lastEventAt: { lt: cutoff } }, { lastEventAt: null, bookedAt: { lt: cutoff } }],
    },
    data: { isStuck: true },
  });
}
