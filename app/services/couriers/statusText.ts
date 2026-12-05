// Shared: turn a courier's status wording into our normalized status.
// Used by adapters whose APIs don't give clear status codes. Order of checks matters.

import type { DeliveryStatus } from "../../lib/status";

export function mapStatusText(text: string | null | undefined, code?: string | null): DeliveryStatus {
  const t = (text ?? "").toLowerCase();
  if (code === "OK") return "DELIVERED"; // TCS delivery code
  if (/return(ed)?\s+(to\s+)?(shipper|origin|sender|merchant)|rts\b|return delivered/.test(t)) return "RETURNED_TO_SHIPPER";
  if (/\bdelivered\b/.test(t) && !/not delivered|undelivered/.test(t)) return "DELIVERED";
  if (/return/.test(t)) return "RETURN_IN_TRANSIT";
  if (/out for delivery|on route|with courier for delivery/.test(t)) return "OUT_FOR_DELIVERY";
  if (/refus|not available|unavailable|unable|incomplete address|wrong address|closed|attempt|failed|not deliver|undeliver|cancel|under review/.test(t))
    return "DELIVERY_FAILED";
  if (/arriv|depart|transit|dispatch|forward|hub|facility|received at|awaiting receiver|collection|warehouse/.test(t))
    return "IN_TRANSIT";
  if (/picked|pick up|pickup/.test(t)) return "PICKED_UP";
  if (/book|information received|shipment created/.test(t)) return "BOOKED";
  return "UNKNOWN";
}

/** "1,234.50", "Rs. 1200", 1200 -> number; empty/invalid -> null */
export function parseAmount(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** Dates without a timezone are treated as Pakistan time. Accepts ISO, "yyyy-mm-dd hh:mm", "dd/mm/yyyy". */
export function parsePkDate(v: unknown): Date | null {
  if (!v || typeof v !== "string") return null;
  const s = v.trim();
  let m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T](\d{1,2}):(\d{2}))?/); // dd/mm/yyyy
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], (m[4] ? +m[4] : 0) - 5, m[5] ? +m[5] : 0));
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/); // no timezone
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], (m[4] ? +m[4] : 0) - 5, m[5] ? +m[5] : 0, m[6] ? +m[6] : 0));
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}
