import db from "../db.server";
import type { SyncInfo } from "../components/SyncCard";

export async function getSyncInfo(shop: string): Promise<SyncInfo> {
  const s = await db.syncState.findUnique({ where: { shop } });
  const locked = !!s?.lockedUntil && s.lockedUntil > new Date();
  return {
    initialImportDoneAt: s?.initialImportDoneAt?.toISOString() ?? null,
    importInProgress: !s?.initialImportDoneAt && (!!s?.bulkOperationId || locked),
    lastOrderSyncAt: s?.lastOrderSyncAt?.toISOString() ?? null,
    lastRunAt: s?.lastRunAt?.toISOString() ?? null,
    lastResult: s?.lastResult ?? null,
    lastError: s?.lastError ?? null,
  };
}
