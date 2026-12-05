// Standard refund/return reason categories (shared by browser + server).

export const REASON_CATEGORIES = [
  { value: "damaged", label: "Damaged / defective" },
  { value: "wrong_size", label: "Wrong size" },
  { value: "wrong_item", label: "Wrong item sent" },
  { value: "not_as_described", label: "Not as described" },
  { value: "changed_mind", label: "Customer changed mind" },
  { value: "courier_issue", label: "Courier issue" },
  { value: "other", label: "Other" },
] as const;

export type ReasonCategory = (typeof REASON_CATEGORIES)[number]["value"];

export function reasonLabel(value: string | null | undefined): string {
  if (!value) return "Uncategorized";
  return REASON_CATEGORIES.find((c) => c.value === value)?.label ?? value;
}

/**
 * Best guess of a category from free text (refund note, Shopify return reason name/handle,
 * customer note, courier failure reason). Returns null if nothing matches.
 */
export function guessReasonCategory(...texts: (string | null | undefined)[]): ReasonCategory | null {
  const t = texts.filter(Boolean).join(" | ").toLowerCase().replace(/[-_]/g, " ");
  if (!t.trim()) return null;
  if (/damag|defect|broken|torn|faulty|stain|tear|hole/.test(t)) return "damaged";
  if (/size|too small|too large|too big|too tight|too loose|\bfit/.test(t)) return "wrong_size";
  if (/wrong item|wrong product|different item|different product|wrong colou?r|wrong article/.test(t)) return "wrong_item";
  if (/not as described|description|quality|colou?r|style|looks different|fabric/.test(t)) return "not_as_described";
  if (/out of stock|suspected fraud|payment declined|staff error/.test(t)) return "other";
  if (/changed? (his |her |their )?mind|unwanted|don'?t want|not needed|no longer|customer cancel|refused/.test(t))
    return "changed_mind";
  if (/courier|delay|late|lost|rto|tcs|postex|leopard|delivery fail|not delivered|returned to shipper/.test(t))
    return "courier_issue";
  if (/other|unknown/.test(t)) return "other";
  return null;
}
