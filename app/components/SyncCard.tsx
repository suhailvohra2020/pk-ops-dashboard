// "Sync now" box shown on Home and Orders pages.

import { useEffect } from "react";
import { useFetcher, useRevalidator } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { formatDate } from "../lib/format";

export type SyncInfo = {
  initialImportDoneAt: string | null;
  importInProgress: boolean;
  lastOrderSyncAt: string | null;
  lastRunAt: string | null;
  lastResult: string | null;
  lastError: string | null;
};

// Only messages worth a toast; progress during the first import is shown in the card itself.
const MESSAGES: Record<string, string> = {
  bulk_started: "Full order import started. This page will update by itself.",
  locked: "A sync is already running. Try again in a minute.",
};

export function SyncCard({ sync }: { sync: SyncInfo }) {
  const fetcher = useFetcher<any>();
  const revalidator = useRevalidator();
  const shopify = useAppBridge();
  const busy = fetcher.state !== "idle";

  // Show a toast after each sync.
  useEffect(() => {
    const d = fetcher.data;
    if (!d) return;
    if (sync.importInProgress && d.status !== "error") return; // automatic polling: stay quiet
    if (d.status === "delta_done") shopify.toast.show(`Synced ${d.count} updated orders`);
    else if (d.status === "error") shopify.toast.show(`Sync failed: ${d.message}`, { isError: true });
    else if (MESSAGES[d.status]) shopify.toast.show(MESSAGES[d.status]);
  }, [fetcher.data, shopify]);

  // While the first import is running, poll every 5 seconds: check status / import when ready.
  useEffect(() => {
    if (!sync.importInProgress) return;
    const id = setInterval(() => {
      if (fetcher.state === "idle") fetcher.submit({}, { method: "POST", action: "/app/sync" });
      revalidator.revalidate();
    }, 5000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sync.importInProgress]);

  return (
    <s-section heading="Shopify sync">
      <s-stack direction="block" gap="small-200">
        {!sync.initialImportDoneAt ? (
          <s-paragraph>
            {sync.importInProgress
              ? `Importing your order history… this can take a few minutes for large stores.${
                  sync.lastResult ? ` (${sync.lastResult})` : ""
                }`
              : "Orders have not been imported yet. Click Sync now to import your full order history."}
          </s-paragraph>
        ) : (
          <s-paragraph>
            Last synced: <s-text type="strong">{formatDate(sync.lastOrderSyncAt, true)}</s-text>
            {sync.lastResult ? ` (${sync.lastResult})` : ""}
          </s-paragraph>
        )}
        {sync.lastError ? (
          <s-banner tone="critical" heading="Last sync had a problem">
            {sync.lastError}
          </s-banner>
        ) : null}
        <s-stack direction="inline" gap="base">
          <s-button
            variant="primary"
            onClick={() => fetcher.submit({}, { method: "POST", action: "/app/sync" })}
            {...(busy ? { loading: true } : {})}
          >
            Sync now
          </s-button>
          {sync.initialImportDoneAt ? (
            <s-button
              variant="tertiary"
              onClick={() => {
                if (confirm("Re-import ALL orders from Shopify? Existing data is kept and refreshed.")) {
                  fetcher.submit({ intent: "reimport" }, { method: "POST", action: "/app/sync" });
                }
              }}
            >
              Re-import everything
            </s-button>
          ) : null}
        </s-stack>
      </s-stack>
    </s-section>
  );
}
