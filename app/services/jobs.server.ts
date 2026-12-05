// The background work: Shopify sync -> courier tracking -> courier payments, for every installed shop.
// Run by the built-in scheduler (scheduler.server.ts) and by POST /jobs/sync.

import db from "../db.server";
import { unauthenticated } from "../shopify.server";
import { runSync } from "./shopify/sync.server";
import { refreshDueTracking } from "./tracking.server";
import { refreshDuePayments } from "./payments.server";

let running = false;

export async function runAllJobs(): Promise<{ ranAt: string; skipped?: string; results: unknown[] }> {
  const ranAt = new Date().toISOString();
  if (running) return { ranAt, skipped: "previous run still in progress", results: [] };
  running = true;
  try {
    const shops = await db.session.findMany({ where: { isOnline: false }, select: { shop: true }, distinct: ["shop"] });
    const results: unknown[] = [];
    for (const { shop } of shops) {
      try {
        const { admin } = await unauthenticated.admin(shop);
        const sync = await runSync(admin, shop);
        const tracking = await refreshDueTracking(shop, { limit: 200, minAgeMinutes: 120 });
        const payments = await refreshDuePayments(shop, { limit: 100, minAgeHours: 12 });
        results.push({ shop, sync, tracking, payments });
      } catch (err: any) {
        console.error(`[jobs] ${shop} failed`, err);
        results.push({ shop, status: "error", message: String(err?.message ?? err) });
      }
    }
    return { ranAt, results };
  } finally {
    running = false;
  }
}
