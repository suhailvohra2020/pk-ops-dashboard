// Payment types (shared by browser + server).
// Detected from the order's payment gateway name in Shopify.

export const PAYMENT_TYPES = [
  { value: "COD", label: "Cash on Delivery", short: "COD", tone: "warning" },
  { value: "BANK_DEPOSIT", label: "Bank Deposit", short: "Bank", tone: "info" },
  { value: "PREPAID", label: "Other prepaid", short: "Prepaid", tone: "success" },
] as const;

export type PaymentType = (typeof PAYMENT_TYPES)[number]["value"];

const COD_PATTERN = /cash\s*on\s*delivery|\bcod\b/i;
const BANK_PATTERN = /bank\s*(deposit|transfer)|\bibft\b|direct\s*deposit/i;

export function paymentTypeFrom(gateways: string[] | null | undefined): PaymentType {
  const g = gateways ?? [];
  if (g.some((x) => COD_PATTERN.test(x))) return "COD";
  if (g.some((x) => BANK_PATTERN.test(x))) return "BANK_DEPOSIT";
  return "PREPAID";
}

export function paymentMeta(type: string | null | undefined) {
  return PAYMENT_TYPES.find((p) => p.value === type) ?? { value: type ?? "", label: type ?? "—", short: type ?? "—", tone: "neutral" as const };
}

/**
 * A COD fee added by a COD-form app (e.g. Releasit) as a separate product line.
 * These lines are not products: they're kept out of product sales and product cost,
 * and shown as "COD fee collected".
 */
export function isCodFeeLine(title: string | null | undefined): boolean {
  return /\bcod\b.*\b(fee|charge)s?\b|cash\s*on\s*delivery\s*(fee|charge)|releasit/i.test(title ?? "");
}

/** Bank deposit counts as "received" once the order is marked Paid in Shopify. */
export function bankDepositReceived(financialStatus: string | null | undefined): boolean {
  return ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"].includes(financialStatus ?? "");
}
