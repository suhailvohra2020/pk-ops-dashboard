// GET /app/finance-export?format=csv|xlsx&from=&to=&t=&inc=...  -> financial report download.

import type { LoaderFunctionArgs } from "react-router";
import ExcelJS from "exceljs";
import { authenticate } from "../shopify.server";
import { COMPONENTS, computeFinance, togglesFromParams, type OrderRow } from "../services/finance.server";
import { dateRangeFromParams } from "../lib/format";
import { statusMeta } from "../lib/status";

const ORDER_COLUMNS: { key: keyof OrderRow; header: string; money?: boolean }[] = [
  { key: "date", header: "Date" },
  { key: "order", header: "Order" },
  { key: "city", header: "City" },
  { key: "payment", header: "Payment" },
  { key: "courier", header: "Courier" },
  { key: "tracking", header: "Tracking #" },
  { key: "status", header: "Delivery status" },
  { key: "earned", header: "Counted as sale" },
  { key: "grossSales", header: "Gross sales", money: true },
  { key: "discounts", header: "Discounts", money: true },
  { key: "netDeliveredSales", header: "Net delivered sales", money: true },
  { key: "cogs", header: "COGS", money: true },
  { key: "shipping", header: "Shipping charges", money: true },
  { key: "returnCharges", header: "Return charges", money: true },
  { key: "codFees", header: "COD fees", money: true },
  { key: "refunds", header: "Refunds", money: true },
  { key: "profit", header: "Estimated earnings", money: true },
  { key: "missingCostUnits", header: "Units without cost" },
];

const cell = (r: OrderRow, k: keyof OrderRow) => (k === "status" ? statusMeta(r.status).label : k === "earned" ? (r.earned ? "Yes" : "No") : r[k]);

function csvEscape(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  // Text starting with = + - @ would run as a formula in Excel (e.g. a malicious customer name).
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const sp = new URL(request.url).searchParams;
  const range = dateRangeFromParams(sp, 30);
  const toggles = togglesFromParams(sp);
  const f = await computeFinance(session.shop, range.gte, range.lte, toggles, range.from, range.to);
  const base = `finance-${range.from}-to-${range.to}`;

  if (sp.get("format") === "csv") {
    const lines = [ORDER_COLUMNS.map((c) => c.header).join(",")];
    for (const r of f.rows) lines.push(ORDER_COLUMNS.map((c) => csvEscape(cell(r, c.key))).join(","));
    return new Response("﻿" + lines.join("\r\n"), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${base}-orders.csv"` },
    });
  }

  // ----- Excel workbook: Summary, Orders, Products, Couriers, Cities, Daily -----
  const wb = new ExcelJS.Workbook();
  wb.creator = "PK Ops Dashboard";
  const MONEY = '#,##0;[Red]-#,##0';
  const header = (ws: ExcelJS.Worksheet) => {
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 1 }];
  };

  const s = f.summary;
  const sum = wb.addWorksheet("Summary");
  sum.columns = [{ header: "Item", key: "k", width: 42 }, { header: "Value", key: "v", width: 18 }];
  header(sum);
  const included = COMPONENTS.filter((c) => toggles[c.key]).map((c) => c.label).join(", ") || "none";
  const lines: [string, number | string, boolean?][] = [
    ["Period", `${range.from} to ${range.to} (orders placed, Pakistan time)`],
    ["Costs included in profit", included],
    ["Gross sales", s.grossSales, true],
    ["Discounts", s.discounts, true],
    ["Shipping collected (delivery fees customers paid)", s.shippingCollected, true],
    ["COD fee collected (COD-fee lines, e.g. Releasit)", s.codFeeCollected, true],
    ["Net sales", s.netSales, true],
    ["Net delivered sales", s.netDeliveredSales, true],
    ["COGS", s.cogs, true],
    ["Shipping charges", s.shipping, true],
    ["Return charges", s.returnCharges, true],
    ["COD fees", s.codFees, true],
    ["Refunds (on counted sales)", s.refunds, true],
    ["Estimated earnings", s.profit, true],
    ["Cancelled order value", s.cancelledValue, true],
    ["Refunded value (all orders in period)", s.refundedValue, true],
    ["Orders placed", f.counts.placed],
    ["Orders fulfilled", f.counts.fulfilled],
    ["Orders delivered", f.counts.delivered],
    ["Orders in transit", f.counts.inTransit],
    ["Orders cancelled", f.counts.cancelled],
    ["Orders returned (RTO)", f.counts.returned],
    ["Orders refunded", f.counts.refunded],
    ["Units sold without a product cost", s.missingCostUnits],
    ["COD delivered (value)", f.cod.deliveredValue, true],
    ["COD received", f.cod.receivedValue, true],
    ["COD pending (cash still with courier)", f.cod.pendingValue, true],
    ["Bank Deposit orders (value)", f.bank.value, true],
    ["Bank Deposit received (marked Paid)", f.bank.receivedValue, true],
    ["Bank Deposit pending", f.bank.pendingValue, true],
    ...f.cancelReasons.map((c): [string, number, boolean] => [`Cancelled: ${c.reason} (${c.orders} orders)`, c.value, true]),
  ];
  for (const [k, v, money] of lines) {
    const row = sum.addRow({ k, v });
    if (money) row.getCell(2).numFmt = MONEY;
  }

  const orders = wb.addWorksheet("Orders");
  orders.columns = ORDER_COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.money ? 14 : c.key === "tracking" ? 18 : 12 }));
  header(orders);
  for (const r of f.rows) orders.addRow(Object.fromEntries(ORDER_COLUMNS.map((c) => [c.key, cell(r, c.key)])));
  ORDER_COLUMNS.forEach((c, i) => c.money && (orders.getColumn(i + 1).numFmt = MONEY));

  const prod = wb.addWorksheet("Products");
  prod.columns = [
    { header: "Product", key: "title", width: 40 },
    { header: "Units sold", key: "units", width: 11 },
    { header: "Sales", key: "sales", width: 14, style: { numFmt: MONEY } },
    { header: "COGS", key: "cogs", width: 14, style: { numFmt: MONEY } },
    { header: "Gross profit", key: "profit", width: 14, style: { numFmt: MONEY } },
    { header: "Margin %", key: "margin", width: 10, style: { numFmt: "0.0" } },
    { header: "Units returned (RTO)", key: "returnedUnits", width: 18 },
    { header: "Cost missing", key: "missing", width: 12 },
  ];
  header(prod);
  for (const p of [...f.products].sort((a, b) => b.profit - a.profit)) prod.addRow({ ...p, missing: p.missingCost ? "Yes" : "" });

  for (const [name, list] of [["Couriers", f.byCourier], ["Cities", f.byCity]] as const) {
    const ws = wb.addWorksheet(name);
    ws.columns = [
      { header: name === "Couriers" ? "Courier" : "City", key: "label", width: 26 },
      { header: "Orders", key: "orders", width: 9 },
      { header: "Delivered", key: "delivered", width: 10 },
      { header: "Returned (RTO)", key: "returned", width: 14 },
      { header: "RTO rate %", key: "rtoRate", width: 11, style: { numFmt: "0.0" } },
      { header: "Net delivered sales", key: "sales", width: 18, style: { numFmt: MONEY } },
      { header: "COGS", key: "cogs", width: 14, style: { numFmt: MONEY } },
      { header: "Courier charges", key: "charges", width: 15, style: { numFmt: MONEY } },
      { header: "Refunds", key: "refunds", width: 12, style: { numFmt: MONEY } },
      { header: "Earnings", key: "profit", width: 14, style: { numFmt: MONEY } },
      { header: "COD received", key: "codReceived", width: 14, style: { numFmt: MONEY } },
      { header: "COD pending", key: "codPending", width: 14, style: { numFmt: MONEY } },
    ];
    header(ws);
    for (const g of list) ws.addRow(g);
  }

  const daily = wb.addWorksheet("Daily");
  daily.columns = [
    { header: "Date", key: "day", width: 12 },
    { header: "Net sales (placed)", key: "netSales", width: 18, style: { numFmt: MONEY } },
    { header: "Profit", key: "profit", width: 14, style: { numFmt: MONEY } },
    { header: "Delivered", key: "delivered", width: 10 },
    { header: "Returned (RTO)", key: "returned", width: 14 },
  ];
  header(daily);
  for (const d of f.daily) daily.addRow(d);

  const buffer = await wb.xlsx.writeBuffer();
  return new Response(buffer as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${base}.xlsx"`,
    },
  });
};
