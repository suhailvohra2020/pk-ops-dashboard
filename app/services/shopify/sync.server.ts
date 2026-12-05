// The sync "brain". Called by the "Sync now" button and by the scheduled job.
//
// First run  -> starts a Shopify BULK OPERATION (imports your whole order history
//               without using up the normal API rate limit).
// Next runs  -> check whether the bulk job finished; when it has, download + import it.
// After that -> fetch only orders updated since the last sync (fast).

import { Readable } from "node:stream";
import readline from "node:readline";
import db from "../../db.server";
import { gql, type AdminClient } from "./graphql.server";
import { BULK_ORDERS_QUERY, BULK_RUN_MUTATION, BULK_STATUS_QUERY } from "./queries";
import { syncOrdersUpdatedSince, upsertOrder } from "./orderSync.server";
import { syncPendingOrderDetails } from "./orderDetails.server";

const LOCK_MINUTES = 30;

export type SyncResult =
  | { status: "locked" }
  | { status: "bulk_started" }
  | { status: "bulk_running"; objectCount: number }
  | { status: "importing" }
  | { status: "delta_done"; count: number }
  | { status: "error"; message: string };

async function getState(shop: string) {
  return db.syncState.upsert({ where: { shop }, create: { shop }, update: {} });
}

/** Atomic lock so two syncs never run at the same time. */
async function acquireLock(shop: string): Promise<boolean> {
  const now = new Date();
  const res = await db.syncState.updateMany({
    where: { shop, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
    data: { lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60 * 1000) },
  });
  return res.count === 1;
}

async function releaseLock(shop: string, result: string, error: string | null) {
  await db.syncState.update({
    where: { shop },
    data: { lockedUntil: null, lastRunAt: new Date(), lastResult: result, lastError: error },
  });
}

export async function runSync(admin: AdminClient, shop: string): Promise<SyncResult> {
  const state = await getState(shop);
  if (!(await acquireLock(shop))) return { status: "locked" };

  try {
    // ---------- Stage A: full history import ----------
    if (!state.initialImportDoneAt) {
      if (!state.bulkOperationId) {
        const startedAt = new Date();
        const data: any = await gql(admin, BULK_RUN_MUTATION, { query: BULK_ORDERS_QUERY });
        const errs = data.bulkOperationRunQuery.userErrors;
        if (errs?.length) throw new Error(`Bulk import could not start: ${JSON.stringify(errs)}`);
        await db.syncState.update({
          where: { shop },
          data: { bulkOperationId: data.bulkOperationRunQuery.bulkOperation.id, bulkStartedAt: startedAt },
        });
        await releaseLock(shop, "Full import started", null);
        return { status: "bulk_started" };
      }

      const data: any = await gql(admin, BULK_STATUS_QUERY, { id: state.bulkOperationId });
      const op = data.node;
      if (!op || ["CREATED", "RUNNING"].includes(op.status)) {
        await releaseLock(shop, `Full import running (${op?.objectCount ?? 0} records so far)`, null);
        return { status: "bulk_running", objectCount: Number(op?.objectCount ?? 0) };
      }
      if (op.status !== "COMPLETED") {
        // FAILED / CANCELED / EXPIRED: clear it so the next run starts a fresh one.
        await db.syncState.update({ where: { shop }, data: { bulkOperationId: null } });
        throw new Error(`Bulk import ${op.status}${op.errorCode ? ` (${op.errorCode})` : ""}. It will restart on the next sync.`);
      }

      // COMPLETED: import in the background (can take minutes); the lock stays held until done.
      const startedAt = state.bulkStartedAt ?? new Date();
      void importBulkFile(shop, op.url)
        .then(async (count) => {
          await db.syncState.update({
            where: { shop },
            data: { initialImportDoneAt: new Date(), lastOrderSyncAt: startedAt, bulkOperationId: null },
          });
          // Refund line items + returns for orders that have them (the rest is picked up by later syncs).
          const details = await syncPendingOrderDetails(admin, shop, 500);
          await releaseLock(shop, `Full import finished: ${count} orders, ${details} with refund/return details`, null);
        })
        .catch(async (err) => {
          console.error("[sync] bulk import failed", err);
          await releaseLock(shop, "Full import failed", String(err?.message ?? err));
        });
      return { status: "importing" };
    }

    // ---------- Stage B: incremental ----------
    const runStartedAt = new Date();
    const since = state.lastOrderSyncAt ?? state.initialImportDoneAt;
    const count = await syncOrdersUpdatedSince(admin, shop, since);
    await db.syncState.update({ where: { shop }, data: { lastOrderSyncAt: runStartedAt } });
    const details = await syncPendingOrderDetails(admin, shop, 100);
    await releaseLock(shop, `Updated ${count} orders${details ? `, ${details} refund/return details` : ""}`, null);
    return { status: "delta_done", count };
  } catch (err: any) {
    const message = String(err?.message ?? err);
    console.error("[sync] failed", message);
    await releaseLock(shop, "Sync failed", message);
    return { status: "error", message };
  }
}

/**
 * Bulk results are a JSONL file: one JSON object per line.
 * Orders come first, then their line items with "__parentId" pointing at the order.
 */
async function importBulkFile(shop: string, url: string | null): Promise<number> {
  if (!url) return 0; // Shop has no orders.
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Could not download bulk file (HTTP ${res.status})`);

  const orders = new Map<string, any>();
  const lineItems = new Map<string, any[]>();
  const rl = readline.createInterface({ input: Readable.fromWeb(res.body as any), crlfDelay: Infinity });

  for await (const line of rl) {
    if (!line.trim()) continue;
    const obj = JSON.parse(line);
    if (obj.__parentId) {
      const list = lineItems.get(obj.__parentId) ?? [];
      list.push(obj);
      lineItems.set(obj.__parentId, list);
    } else if (typeof obj.id === "string" && obj.id.includes("/Order/")) {
      orders.set(obj.id, obj);
    }
  }

  let count = 0;
  for (const [id, order] of orders) {
    try {
      await upsertOrder(shop, order, lineItems.get(id) ?? []);
      count++;
    } catch (err) {
      console.error(`[sync] could not save ${order?.name ?? id}`, err);
    }
  }
  return count;
}

/** Start the whole import again from scratch (used by the "Re-import everything" button). */
export async function resetImport(shop: string) {
  await db.syncState.upsert({
    where: { shop },
    create: { shop },
    update: { initialImportDoneAt: null, bulkOperationId: null, bulkStartedAt: null, lockedUntil: null },
  });
}
