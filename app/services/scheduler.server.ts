// Built-in scheduler for production: runs the background jobs every SYNC_INTERVAL_MINUTES (default 15).
// Turn it on with ENABLE_SCHEDULER=true. Run only ONE app instance with it on (Render "Starter" = 1 instance).
// Alternative: leave it off and call POST /jobs/sync from an external cron.

import { runAllJobs } from "./jobs.server";

declare global {
  // eslint-disable-next-line no-var
  var __pkOpsSchedulerStarted: boolean | undefined;
}

export function startScheduler() {
  if (process.env.ENABLE_SCHEDULER !== "true" || globalThis.__pkOpsSchedulerStarted) return;
  globalThis.__pkOpsSchedulerStarted = true;
  const minutes = Math.max(5, Number(process.env.SYNC_INTERVAL_MINUTES) || 15);
  console.log(`[scheduler] background sync every ${minutes} minutes`);

  const tick = async () => {
    try {
      const r = await runAllJobs();
      console.log(`[scheduler] run finished`, JSON.stringify(r).slice(0, 2000));
    } catch (err) {
      console.error("[scheduler] run failed", err);
    } finally {
      setTimeout(tick, minutes * 60_000);
    }
  };
  // First run 1 minute after start-up, so deploys finish booting first.
  setTimeout(tick, 60_000);
}
