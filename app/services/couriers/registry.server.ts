// All courier adapters. Add new couriers here (Stage 4 adds PostEx).

import { tcsAdapter } from "./tcs.server";
import type { CourierAdapter } from "./types";

export const ADAPTERS: Record<string, CourierAdapter> = {
  [tcsAdapter.code]: tcsAdapter,
};

export function getAdapter(code: string | null | undefined): CourierAdapter | null {
  return (code && ADAPTERS[code]) || null;
}
