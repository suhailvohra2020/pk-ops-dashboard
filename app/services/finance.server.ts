// Financial summary for orders PLACED in a date range (Pakistan days).
//
// Definitions (shown on the page too):
//   Gross sales        = Σ unit price × quantity of non-cancelled orders
//   Discounts          = Σ order discounts of non-cancelled orders
//   Net sales          = Gross sales − Discounts
//   "Earned" orders    = COD orders that were DELIVERED + prepaid orders that were shipped/fulfilled and not returned
//   Net delivered sales= Σ (order total − tax) of earned orders   (includes the shipping fee the customer paid)
//   COGS               = Σ product cost × quantity still on the order (after removals/refunds) of earned orders
//   Courier charges    = shipping + return (RTO) charges + COD fees for ALL shipments of the period's orders
//   Refunds            = Σ refunds on earned orders
//   Net profit         = Net delivered sales − COGS − shipping − return charges − COD fees − refunds
//                        (each cost can be switched off with the toggles)

import db from "../db.server";
import { courierName } from "../lib/couriers";
import { TIMEZONE } from "../lib/format";
import { shipmentMoney, RTO_STATUSES } from "./charges.server";
import { loadCostLookup } from "./costs.server";
import { bankDepositReceived, isCodFeeLine } from "../lib/payments";

const CANCEL_REASONS: Record<string, string> = {
  CUSTOMER: "Customer changed or cancelled order",
  INVENTORY: "Items unavailable / out of stock",
  FRAUD: "Fraudulent order",
  DECLINED: "Payment declined",
  STAFF: "Staff error",
  OTHER: "Other",
};

import { COMPONENTS, type Toggles } from "../lib/financeComponents";
export { COMPONENTS, type ComponentKey, type Toggles } from "../lib/financeComponents";

const IN_TRANSIT = new Set(["BOOKED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERY_FAILED"]);
const FULFILLED = new Set(["FULFILLED", "PARTIALLY_FULFILLED"]);
const r2 = (n: number) => Math.round(n * 100) / 100;

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const pkDayOf = (d: Date) => dayFmt.format(d); // "2026-12-05"

export type OrderRow = {
  date: string;
  order: string;
  legacyId: string;
  city: string;
  payment: string;
  courier: string;
  tracking: string;
  status: string;
  earned: boolean;
  grossSales: number;
  discounts: number;
  netDeliveredSales: number;
  cogs: number;
  shipping: number;
  returnCharges: number;
  codFees: number;
  refunds: number;
  profit: number;
  missingCostUnits: number;
};

type Group = { key: string; label: string; orders: number; delivered: number; returned: number; sales: number; cogs: number; charges: number; refunds: number; profit: number; codReceived: number; codPending: number };
const newGroup = (key: string, label: string): Group => ({ key, label, orders: 0, delivered: 0, returned: 0, sales: 0, cogs: 0, charges: 0, refunds: 0, profit: 0, codReceived: 0, codPending: 0 });

export async function computeFinance(shop: string, from: Date, to: Date, toggles: Toggles, fromDay: string, toDay: string) {
  const [orders, accounts, costOf] = await Promise.all([
    db.order.findMany({
      where: { shop, createdAt: { gte: from, lte: to } },
      orderBy: { createdAt: "asc" },
      select: {
        legacyId: true, name: true, createdAt: true, city: true, paymentType: true, courierCode: true, trackingNumber: true,
        deliveryStatus: true, fulfillmentStatus: true, cancelledAt: true, cancelReason: true, financialStatus: true,
        total: true, currentTotal: true, tax: true, discounts: true, refunded: true, shippingCharged: true,
        lineItems: { select: { variantId: true, productId: true, sku: true, title: true, variantTitle: true, quantity: true, currentQuantity: true, unitPrice: true, totalDiscount: true } },
        shipments: { select: { status: true, codAmount: true, shippingCharge: true, returnCharge: true, codFee: true, courierCode: true, codPaid: true } },
        refunds: { select: { amount: true } },
      },
    }),
    db.courierAccount.findMany({ where: { shop } }),
    loadCostLookup(shop),
  ]);
  const defaults = new Map(accounts.map((a) => [a.code, a]));

  const sum = {
    grossSales: 0, discounts: 0, netSales: 0, netDeliveredSales: 0, cogs: 0, shipping: 0, returnCharges: 0, codFees: 0, refunds: 0, profit: 0,
    cancelledValue: 0, refundedValue: 0, missingCostUnits: 0, estimatedCharges: 0,
    shippingCollected: 0, // delivery fees customers paid (non-cancelled orders)
    codFeeCollected: 0, // COD-fee lines added by a COD app such as Releasit (non-cancelled orders)
  };
  // Cash on Delivery: delivered COD parcels, split by whether the courier has paid you yet.
  const cod = { deliveredOrders: 0, deliveredValue: 0, receivedOrders: 0, receivedValue: 0, pendingOrders: 0, pendingValue: 0 };
  // Bank Deposit orders (non-cancelled): "received" once marked Paid in Shopify.
  const bank = { orders: 0, value: 0, receivedOrders: 0, receivedValue: 0, pendingOrders: 0, pendingValue: 0 };
  const cancelReasons = new Map<string, { reason: string; orders: number; value: number }>();
  const counts = { placed: 0, fulfilled: 0, delivered: 0, inTransit: 0, cancelled: 0, returned: 0, refunded: 0, earned: 0 };
  const byCourier = new Map<string, Group>();
  const byCity = new Map<string, Group>();
  const products = new Map<string, { key: string; title: string; units: number; sales: number; cogs: number; profit: number; returnedUnits: number; missingCost: boolean }>();
  const daily = new Map<string, { day: string; netSales: number; profit: number; delivered: number; returned: number }>();
  const rows: OrderRow[] = [];

  // Pre-fill every day so the charts have no gaps.
  for (let d = new Date(`${fromDay}T12:00:00Z`); pkDayOf(d) <= toDay; d = new Date(d.getTime() + 86_400_000)) {
    const k = pkDayOf(d);
    daily.set(k, { day: k, netSales: 0, profit: 0, delivered: 0, returned: 0 });
    if (daily.size > 400) break;
  }

  for (const o of orders) {
    const cancelled = !!o.cancelledAt;
    const returned = RTO_STATUSES.has(o.deliveryStatus);
    const delivered = o.deliveryStatus === "DELIVERED";
    const isCod = o.paymentType === "COD";
    const earned = !cancelled && (isCod ? delivered : !returned && o.deliveryStatus !== "CANCELLED" && (FULFILLED.has(o.fulfillmentStatus ?? "") || o.shipments.length > 0));

    counts.placed++;
    if (FULFILLED.has(o.fulfillmentStatus ?? "")) counts.fulfilled++;
    if (delivered) counts.delivered++;
    if (IN_TRANSIT.has(o.deliveryStatus)) counts.inTransit++;
    if (cancelled) counts.cancelled++;
    if (returned) counts.returned++;
    if (o.refunded > 0) counts.refunded++;
    if (earned) counts.earned++;

    const productLines = o.lineItems.filter((li) => !isCodFeeLine(li.title));
    const gross = cancelled ? 0 : productLines.reduce((a, li) => a + li.unitPrice * li.quantity, 0);
    const discounts = cancelled ? 0 : o.discounts;
    const refunds = o.refunds.reduce((a, r) => a + r.amount, 0);
    if (cancelled) {
      sum.cancelledValue += o.total;
      const reason = CANCEL_REASONS[o.cancelReason ?? ""] ?? (o.cancelReason || "No reason given");
      const c = cancelReasons.get(reason) ?? { reason, orders: 0, value: 0 };
      c.orders++;
      c.value += o.total;
      cancelReasons.set(reason, c);
    } else {
      sum.shippingCollected += o.shippingCharged;
      sum.codFeeCollected += o.lineItems
        .filter((li) => isCodFeeLine(li.title))
        .reduce((a, li) => a + li.unitPrice * li.currentQuantity, 0);
      if (o.paymentType === "BANK_DEPOSIT") {
        const received = bankDepositReceived(o.financialStatus);
        bank.orders++;
        bank.value += o.total;
        if (received) {
          bank.receivedOrders++;
          bank.receivedValue += o.total;
        } else {
          bank.pendingOrders++;
          bank.pendingValue += o.total;
        }
      }
    }
    sum.refundedValue += refunds;

    // Courier charges for every shipment of the order (RTO shipping is a real cost).
    let shipping = 0, returnCharges = 0, codFees = 0, codReceived = 0, codPending = 0;
    for (const s of o.shipments) {
      const m = shipmentMoney(s, o, defaults.get(s.courierCode));
      shipping += m.shipping;
      returnCharges += m.returnCharge;
      codFees += m.codFee;
      if (m.estimated) sum.estimatedCharges++;
      if (m.collected > 0) {
        if (s.codPaid) codReceived += m.collected;
        else codPending += m.collected;
      }
    }
    if (codReceived + codPending > 0) {
      cod.deliveredOrders++;
      cod.deliveredValue += codReceived + codPending;
      if (codPending > 0) {
        cod.pendingOrders++;
        cod.pendingValue += codPending;
      } else cod.receivedOrders++;
      cod.receivedValue += codReceived;
    }

    let netDelivered = 0, cogs = 0, missingCostUnits = 0;
    if (earned) {
      netDelivered = o.total - o.tax;
      for (const li of productLines) {
        const qty = li.currentQuantity;
        if (qty <= 0) continue;
        const cost = costOf(li.variantId, li.sku);
        if (cost === null) missingCostUnits += qty;
        else cogs += cost * qty;
      }
    }
    const appliedRefunds = earned ? refunds : 0;
    const profit =
      netDelivered -
      (toggles.cogs ? cogs : 0) -
      (toggles.shipping ? shipping : 0) -
      (toggles.returns ? returnCharges : 0) -
      (toggles.codFees ? codFees : 0) -
      (toggles.refunds ? appliedRefunds : 0);

    sum.grossSales += gross;
    sum.discounts += discounts;
    sum.netDeliveredSales += netDelivered;
    sum.cogs += cogs;
    sum.shipping += shipping;
    sum.returnCharges += returnCharges;
    sum.codFees += codFees;
    sum.refunds += appliedRefunds;
    sum.profit += profit;
    sum.missingCostUnits += missingCostUnits;

    const charges = (toggles.shipping ? shipping : 0) + (toggles.returns ? returnCharges : 0) + (toggles.codFees ? codFees : 0);
    const add = (map: Map<string, Group>, key: string, label: string) => {
      const g = map.get(key) ?? newGroup(key, label);
      g.orders++;
      if (delivered) g.delivered++;
      if (returned) g.returned++;
      g.sales += netDelivered;
      g.cogs += toggles.cogs ? cogs : 0;
      g.charges += charges;
      g.refunds += toggles.refunds ? appliedRefunds : 0;
      g.profit += profit;
      g.codReceived += codReceived;
      g.codPending += codPending;
      map.set(key, g);
    };
    const courier = o.courierCode ?? "none";
    add(byCourier, courier, courier === "none" ? "No courier / not shipped" : courierName(courier));
    add(byCity, o.city ?? "Unknown", o.city ?? "Unknown");

    // Products (gross margin per product: sales after line discounts − cost; order-level costs not allocated)
    if (earned || returned) {
      for (const li of productLines) {
        const key = li.productId ?? li.title;
        const p = products.get(key) ?? { key, title: li.title, units: 0, sales: 0, cogs: 0, profit: 0, returnedUnits: 0, missingCost: false };
        if (returned) p.returnedUnits += li.quantity;
        else if (li.currentQuantity > 0) {
          const share = li.quantity > 0 ? li.currentQuantity / li.quantity : 0;
          const lineSales = li.unitPrice * li.currentQuantity - li.totalDiscount * share;
          const cost = costOf(li.variantId, li.sku);
          if (cost === null) p.missingCost = true;
          const lineCogs = (cost ?? 0) * li.currentQuantity;
          p.units += li.currentQuantity;
          p.sales += lineSales;
          p.cogs += lineCogs;
          p.profit += lineSales - lineCogs;
        }
        products.set(key, p);
      }
    }

    const day = daily.get(pkDayOf(o.createdAt));
    if (day) {
      day.netSales += gross - discounts;
      day.profit += profit;
      if (delivered) day.delivered++;
      if (returned) day.returned++;
    }

    rows.push({
      date: pkDayOf(o.createdAt),
      order: o.name,
      legacyId: o.legacyId,
      city: o.city ?? "",
      payment: o.paymentType,
      courier: courier === "none" ? "" : courierName(courier),
      tracking: o.trackingNumber ?? "",
      status: o.deliveryStatus,
      earned,
      grossSales: r2(gross),
      discounts: r2(discounts),
      netDeliveredSales: r2(netDelivered),
      cogs: r2(cogs),
      shipping: r2(shipping),
      returnCharges: r2(returnCharges),
      codFees: r2(codFees),
      refunds: r2(appliedRefunds),
      profit: r2(profit),
      missingCostUnits,
    });
  }

  sum.netSales = sum.grossSales - sum.discounts;
  const round = <T extends Record<string, number>>(obj: T) =>
    Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, r2(v)])) as T;
  const groupOut = (g: Group) => ({ ...round({ sales: g.sales, cogs: g.cogs, charges: g.charges, refunds: g.refunds, profit: g.profit, codReceived: g.codReceived, codPending: g.codPending }), key: g.key, label: g.label, orders: g.orders, delivered: g.delivered, returned: g.returned, rtoRate: g.delivered + g.returned > 0 ? (g.returned / (g.delivered + g.returned)) * 100 : 0 });
  const productList = [...products.values()].map((p) => ({ ...p, sales: r2(p.sales), cogs: r2(p.cogs), profit: r2(p.profit), margin: p.sales > 0 ? (p.profit / p.sales) * 100 : 0 }));
  const sold = productList.filter((p) => p.units > 0);

  return {
    summary: round(sum),
    counts,
    cod: round(cod),
    bank: round(bank),
    cancelReasons: [...cancelReasons.values()].map((c) => ({ ...c, value: r2(c.value) })).sort((a, b) => b.orders - a.orders),
    margin: sum.netDeliveredSales > 0 ? (sum.profit / sum.netDeliveredSales) * 100 : 0,
    byCourier: [...byCourier.values()].map(groupOut).sort((a, b) => b.orders - a.orders),
    byCity: [...byCity.values()].map(groupOut).sort((a, b) => b.orders - a.orders),
    bestProducts: [...sold].sort((a, b) => b.profit - a.profit).slice(0, 10),
    worstProducts: [...sold].sort((a, b) => a.profit - b.profit).slice(0, 10),
    mostReturned: productList.filter((p) => p.returnedUnits > 0).sort((a, b) => b.returnedUnits - a.returnedUnits).slice(0, 10),
    products: productList,
    daily: [...daily.values()].map((d) => ({ ...d, netSales: r2(d.netSales), profit: r2(d.profit) })),
    rows,
  };
}

/** Read toggles from the URL: ?t=1&inc=cogs&inc=shipping... (no t = everything on). */
export function togglesFromParams(sp: URLSearchParams): Toggles {
  const all = Object.fromEntries(COMPONENTS.map((c) => [c.key, true])) as Toggles;
  if (sp.get("t") !== "1") return all;
  const inc = new Set(sp.getAll("inc"));
  return Object.fromEntries(COMPONENTS.map((c) => [c.key, inc.has(c.key)])) as Toggles;
}
