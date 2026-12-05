// All courier adapters. To add a courier (e.g. Leopards):
//   1. create leopards.server.ts implementing CourierAdapter (see types.ts)
//   2. add it below
//   3. make sure app/lib/couriers.ts can detect it from the Shopify "tracking company"
// Settings, Shipments, Couriers and Reconciliation pages pick it up automatically.

import { postexAdapter } from "./postex.server";
import { tcsAdapter } from "./tcs.server";
import type { CourierAdapter } from "./types";

export const ADAPTERS: Record<string, CourierAdapter> = {
  [tcsAdapter.code]: tcsAdapter,
  [postexAdapter.code]: postexAdapter,
};

export function getAdapter(code: string | null | undefined): CourierAdapter | null {
  return (code && ADAPTERS[code]) || null;
}
