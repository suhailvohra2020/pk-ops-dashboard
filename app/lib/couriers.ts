// Courier list + detection from the "Tracking company" you type in Shopify.
// Stage 4 adds full adapters; to support a new courier, add it here first.

export const COURIERS: { code: string; name: string; match: RegExp }[] = [
  { code: "tcs", name: "TCS", match: /\btcs\b/i },
  { code: "postex", name: "PostEx", match: /post\s*ex/i },
  { code: "leopards", name: "Leopards", match: /leopard/i },
  { code: "mnp", name: "M&P", match: /\bm\s*&\s*p\b|m and p|mulphilog/i },
  { code: "trax", name: "Trax", match: /\btrax\b/i },
];

export function detectCourier(trackingCompany: string | null | undefined, trackingUrl?: string | null): string {
  const text = `${trackingCompany ?? ""} ${trackingUrl ?? ""}`;
  for (const c of COURIERS) {
    if (c.match.test(text)) return c.code;
  }
  return "unknown";
}

export function courierName(code: string | null | undefined): string {
  if (!code) return "—";
  return COURIERS.find((c) => c.code === code)?.name ?? (code === "unknown" ? "Other / unknown" : code);
}
