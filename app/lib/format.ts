// Shared formatting helpers (PKR, Pakistan time).

export const TIMEZONE = "Asia/Karachi";

const pkr = new Intl.NumberFormat("en-PK", {
  style: "currency",
  currency: "PKR",
  maximumFractionDigits: 0,
});

export function formatPKR(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return pkr.format(value);
}

export function formatDate(value: string | Date | null | undefined, withTime = false): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleString("en-GB", {
    timeZone: TIMEZONE,
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

/** "2026-12-05" (a day in Pakistan) -> UTC Date at the start/end of that day. */
export function pkDayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000+05:00`);
}
export function pkDayEnd(day: string): Date {
  return new Date(`${day}T23:59:59.999+05:00`);
}

export function money(amount: string | number | null | undefined): number {
  const n = Number(amount ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

/** Pakistani phones: keep the last 10 digits (3xxxxxxxxx) so +92 / 0092 / 03xx all match. */
export function phoneDigits(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7) return null;
  return digits.slice(-10);
}

/** " karachi " -> "Karachi" */
export function normalizeCity(city: string | null | undefined): string | null {
  if (!city) return null;
  const c = city.trim().replace(/\s+/g, " ");
  if (!c) return null;
  return c
    .toLowerCase()
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
