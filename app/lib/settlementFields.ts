// Fields a settlement CSV column can be mapped to (shared by browser + server).

export const CSV_FIELDS = [
  { key: "trackingNumber", label: "Tracking / CN number (required)" },
  { key: "codAmount", label: "COD amount" },
  { key: "paidAmount", label: "Amount paid to you" },
  { key: "shippingCharge", label: "Delivery / shipping charges" },
  { key: "returnCharge", label: "Return / RTO charges" },
  { key: "codFee", label: "COD fee" },
  { key: "paidAt", label: "Payment date" },
  { key: "paymentRef", label: "Payment / CPR / invoice number" },
] as const;

export type CsvField = (typeof CSV_FIELDS)[number]["key"];
