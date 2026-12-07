// Import a courier settlement / payment report (CSV) and apply it to shipments.
// Works with any courier: columns are detected from the header names and can be changed before applying.

import db from "../db.server";
import { parseAmount, parsePkDate } from "./couriers/statusText";
import type { CsvField } from "../lib/settlementFields";

export { CSV_FIELDS, type CsvField } from "../lib/settlementFields";

// Most specific patterns first.
const DETECT: [CsvField, RegExp][] = [
  ["codFee", /cod\s*(fee|charge|handling)|handling/i],
  ["returnCharge", /return|rto|reversal/i],
  ["paidAt", /(payment|paid|settle\w*)\s*date|paid\s*on/i],
  ["paymentRef", /cpr|invoice\s*(no|number|#)|payment\s*(ref|no)|reference/i],
  ["trackingNumber", /\bcn\b|cn\s*(no|number|#)|consignment|tracking|airway|awb/i],
  ["paidAmount", /amount\s*paid|paid\s*amount|net\s*(amount|payable)|payable|transferred|settled\s*amount/i],
  ["shippingCharge", /delivery\s*charge|shipping|freight|service\s*charge|charges|fee/i],
  ["codAmount", /\bcod\b|cod\s*amount|invoice\s*(amount|payment)|collect|amount/i],
];

/** Minimal RFC 4180 CSV parser (quotes, commas/newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((v) => v.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v.trim() !== "")) rows.push(row);
  return rows;
}

/** column index -> field (or "") */
export function detectMapping(headers: string[]): string[] {
  const used = new Set<CsvField>();
  return headers.map((h) => {
    for (const [field, re] of DETECT) {
      if (!used.has(field) && re.test(h)) {
        used.add(field);
        return field;
      }
    }
    return "";
  });
}

export async function createPreview(shop: string, courierCode: string, fileName: string, text: string) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("The file has no data rows. Export the report as CSV (Excel: File → Save As → CSV).");
  const mapping = detectMapping(rows[0]);
  return db.settlementImport.create({
    data: {
      shop,
      courierCode,
      fileName,
      status: "PREVIEW",
      csv: text,
      mapping: JSON.stringify(mapping),
      rows: rows.length - 1,
    },
  });
}

const normTn = (v: string) => v.replace(/\s+/g, "").replace(/^'+/, "").toUpperCase();

export async function applyImport(shop: string, importId: string, mapping: string[]) {
  const imp = await db.settlementImport.findFirst({ where: { id: importId, shop, status: "PREVIEW" } });
  if (!imp?.csv) throw new Error("Import not found or already applied");
  const tnCol = mapping.indexOf("trackingNumber");
  if (tnCol < 0) throw new Error("Choose which column has the tracking / CN number");

  const rows = parseCsv(imp.csv).slice(1);
  const col = (f: CsvField) => mapping.indexOf(f);
  const cell = (row: string[], f: CsvField) => (col(f) >= 0 ? (row[col(f)] ?? "").trim() : "");

  let matched = 0;
  const unmatched: string[] = [];
  for (const row of rows) {
    const tn = normTn(row[tnCol] ?? "");
    if (!tn) continue;
    const shipments = await db.shipment.findMany({
      where: { order: { shop }, courierCode: imp.courierCode, trackingNumber: tn },
      select: { id: true, codPaid: true },
    });
    // Tracking numbers in Shopify may contain different casing/spaces; fall back to a broader match.
    const found =
      shipments.length || tn.length < 8
        ? shipments
        : await db.shipment.findMany({
            where: { order: { shop }, courierCode: imp.courierCode, trackingNumber: { contains: tn } },
            select: { id: true, codPaid: true },
          });
    if (!found.length) {
      unmatched.push(tn);
      continue;
    }
    matched++;
    const paidAmount = parseAmount(cell(row, "paidAmount"));
    const data: Record<string, unknown> = { chargeSource: "CSV" };
    const codAmount = parseAmount(cell(row, "codAmount"));
    const shippingCharge = parseAmount(cell(row, "shippingCharge"));
    const returnCharge = parseAmount(cell(row, "returnCharge"));
    const codFee = parseAmount(cell(row, "codFee"));
    const paidAt = parsePkDate(cell(row, "paidAt"));
    const paymentRef = cell(row, "paymentRef");
    if (codAmount !== null) data.codAmount = Math.abs(codAmount);
    if (shippingCharge !== null) data.shippingCharge = Math.abs(shippingCharge);
    if (returnCharge !== null) data.returnCharge = Math.abs(returnCharge);
    if (codFee !== null) data.codFee = Math.abs(codFee);
    // 0 = nothing paid for this row. Negative = charges deducted (e.g. RTO), still recorded.
    if (paidAmount !== null && paidAmount !== 0) {
      data.codPaidAmount = paidAmount;
      if (paidAmount > 0) data.codPaid = true;
    }
    if (paidAt) {
      data.codPaidAt = paidAt;
      data.codPaid = true;
    }
    if (paymentRef) data.paymentRef = paymentRef;
    for (const s of found) await db.shipment.update({ where: { id: s.id }, data });
  }

  await db.settlementImport.update({
    where: { id: imp.id },
    data: { status: "APPLIED", csv: null, mapping: JSON.stringify(mapping), matched, unmatched: JSON.stringify(unmatched.slice(0, 500)) },
  });
  return { rows: rows.length, matched, unmatched };
}
