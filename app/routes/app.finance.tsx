// Financial summary: sales, profit (toggleable formula), counts, breakdowns, charts, export.  URL: /app/finance

import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useLoaderData, useLocation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { computeFinance, togglesFromParams } from "../services/finance.server";
import { COMPONENTS } from "../lib/financeComponents";
import { LineChart, StackedBars } from "../components/Charts";
import { dateRangeFromParams, formatDate, formatPKR, pkDay } from "../lib/format";
import { downloadFile } from "../lib/download";

function presets() {
  const today = pkDay(0);
  const [y, m] = today.split("-").map(Number);
  const firstThis = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
  const lastMonthStart = `${lastMonthEnd.slice(0, 7)}-01`;
  return [
    { label: "Today", from: today, to: today },
    { label: "Last 7 days", from: pkDay(-6), to: today },
    { label: "Last 30 days", from: pkDay(-29), to: today },
    { label: "This month", from: firstThis, to: today },
    { label: "Last month", from: lastMonthStart, to: lastMonthEnd },
  ];
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const sp = new URL(request.url).searchParams;
  const range = dateRangeFromParams(sp, 30);
  const toggles = togglesFromParams(sp);
  const f = await computeFinance(session.shop, range.gte, range.lte, toggles, range.from, range.to);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { rows: _rows, products: _products, ...rest } = f; // rows are only needed for export
  return { range: { from: range.from, to: range.to }, toggles, presets: presets(), ...rest };
};

function Tile({ label, value, note, strong }: { label: string; value: string; note?: string; strong?: boolean }) {
  return (
    <s-box padding="base" borderWidth="base" borderRadius="base" background={strong ? "subdued" : undefined}>
      <s-stack direction="block" gap="small-300">
        <s-text color="subdued">{label}</s-text>
        <s-heading>{value}</s-heading>
        {note ? <s-text color="subdued">{note}</s-text> : null}
      </s-stack>
    </s-box>
  );
}

function GroupTable({ rows, first, showCod }: { rows: { key: string; label: string; orders: number; delivered: number; returned: number; rtoRate: number; sales: number; cogs: number; charges: number; refunds: number; profit: number; codReceived: number; codPending: number }[]; first: string; showCod?: boolean }) {
  return (
    <s-table>
      <s-table-header-row>
        <s-table-header listSlot="primary">{first}</s-table-header>
        <s-table-header format="numeric">Orders</s-table-header>
        <s-table-header format="numeric">Delivered</s-table-header>
        <s-table-header format="numeric">RTO</s-table-header>
        <s-table-header format="numeric">RTO rate</s-table-header>
        <s-table-header format="currency">Net delivered sales</s-table-header>
        <s-table-header format="currency">COGS</s-table-header>
        <s-table-header format="currency">Courier charges</s-table-header>
        <s-table-header format="currency">Refunds</s-table-header>
        <s-table-header format="currency">Earnings</s-table-header>
        {showCod ? <s-table-header format="currency">COD received</s-table-header> : null}
        {showCod ? <s-table-header format="currency">COD pending</s-table-header> : null}
      </s-table-header-row>
      <s-table-body>
        {rows.map((g) => (
          <s-table-row key={g.key}>
            <s-table-cell>{g.label}</s-table-cell>
            <s-table-cell>{g.orders}</s-table-cell>
            <s-table-cell>{g.delivered}</s-table-cell>
            <s-table-cell>{g.returned}</s-table-cell>
            <s-table-cell>{g.rtoRate.toFixed(1)}%</s-table-cell>
            <s-table-cell>{formatPKR(g.sales)}</s-table-cell>
            <s-table-cell>{formatPKR(g.cogs)}</s-table-cell>
            <s-table-cell>{formatPKR(g.charges)}</s-table-cell>
            <s-table-cell>{formatPKR(g.refunds)}</s-table-cell>
            <s-table-cell>{g.profit < 0 ? <s-text tone="critical">{formatPKR(g.profit)}</s-text> : formatPKR(g.profit)}</s-table-cell>
            {showCod ? <s-table-cell>{formatPKR(g.codReceived)}</s-table-cell> : null}
            {showCod ? <s-table-cell>{formatPKR(g.codPending)}</s-table-cell> : null}
          </s-table-row>
        ))}
      </s-table-body>
    </s-table>
  );
}

function ProductTable({ rows, showReturns }: { rows: { key: string; title: string; units: number; sales: number; cogs: number; profit: number; margin: number; returnedUnits: number; missingCost: boolean }[]; showReturns?: boolean }) {
  if (!rows.length) return <s-paragraph>No products in this period.</s-paragraph>;
  return (
    <s-table>
      <s-table-header-row>
        <s-table-header listSlot="primary">Product</s-table-header>
        <s-table-header format="numeric">{showReturns ? "Units returned" : "Units sold"}</s-table-header>
        <s-table-header format="currency">Sales</s-table-header>
        <s-table-header format="currency">Gross profit</s-table-header>
        <s-table-header format="numeric">Margin</s-table-header>
      </s-table-header-row>
      <s-table-body>
        {rows.map((p) => (
          <s-table-row key={p.key}>
            <s-table-cell>
              {p.title} {p.missingCost ? <s-badge tone="warning">No cost</s-badge> : null}
            </s-table-cell>
            <s-table-cell>{showReturns ? p.returnedUnits : p.units}</s-table-cell>
            <s-table-cell>{formatPKR(p.sales)}</s-table-cell>
            <s-table-cell>{formatPKR(p.profit)}</s-table-cell>
            <s-table-cell>{p.sales > 0 ? `${p.margin.toFixed(1)}%` : "—"}</s-table-cell>
          </s-table-row>
        ))}
      </s-table-body>
    </s-table>
  );
}

export default function Finance() {
  const d = useLoaderData<typeof loader>();
  const { range, toggles, summary: s, counts } = d;
  const location = useLocation();
  const shopify = useAppBridge();
  const query = location.search.replace(/^\?/, "");
  const exportFile = (format: "csv" | "xlsx") =>
    downloadFile(`/app/finance-export?format=${format}&${query}`, `finance.${format}`).catch((e) =>
      shopify.toast.show(String(e), { isError: true }),
    );
  const activeQuery = (from: string, to: string) => {
    const sp = new URLSearchParams(location.search);
    sp.set("from", from);
    sp.set("to", to);
    return `/app/finance?${sp.toString()}`;
  };
  const minus = (key: (typeof COMPONENTS)[number]["key"], label: string, value: number) =>
    toggles[key] ? ` − ${label} ${formatPKR(value)}` : "";

  return (
    <s-page heading="Finance" inlineSize="large">
      <s-button slot="primary-action" variant="primary" onClick={() => exportFile("xlsx")}>
        Export Excel
      </s-button>
      <s-button slot="secondary-actions" onClick={() => exportFile("csv")}>
        Export CSV
      </s-button>

      <s-section heading="Period and profit formula">
        <s-stack direction="block" gap="base">
          <s-stack direction="inline" gap="small-200">
            {d.presets.map((p) => (
              <s-button key={p.label} href={activeQuery(p.from, p.to)} variant={p.from === range.from && p.to === range.to ? "primary" : "secondary"}>
                {p.label}
              </s-button>
            ))}
          </s-stack>
          <Form method="get" action="/app/finance">
            <input type="hidden" name="t" value="1" />
            <s-stack direction="block" gap="base">
              <s-stack direction="inline" gap="base" alignItems="end">
                <s-date-field name="from" label="From (order date)" value={range.from} />
                <s-date-field name="to" label="To" value={range.to} />
              </s-stack>
              <s-stack direction="inline" gap="base">
                <s-text>Subtract from sales:</s-text>
                {COMPONENTS.map((c) => (
                  <s-checkbox key={c.key} name="inc" value={c.key} label={c.label} {...(toggles[c.key] ? { checked: true } : {})} />
                ))}
              </s-stack>
              <s-button type="submit" variant="primary">
                Apply
              </s-button>
            </s-stack>
          </Form>
        </s-stack>
      </s-section>

      {s.missingCostUnits > 0 && toggles.cogs ? (
        <s-banner tone="warning" heading={`${s.missingCostUnits} units sold have no product cost`}>
          Profit is overstated until you add costs. <s-link href="/app/costs?missing=1">Add product costs</s-link>
        </s-banner>
      ) : null}

      <s-section heading={`Orders placed ${formatDate(range.from)} – ${formatDate(range.to)}`}>
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(170px, 1fr))" gap="base">
          <Tile label="Gross sales" value={formatPKR(s.grossSales)} />
          <Tile label="Discounts" value={formatPKR(s.discounts)} />
          <Tile label="Shipping collected" value={formatPKR(s.shippingCollected)} note="delivery fees customers paid" />
          {s.codFeeCollected > 0 ? <Tile label="COD fee collected" value={formatPKR(s.codFeeCollected)} note="COD-fee lines (e.g. Releasit)" /> : null}
          <Tile label="Refunds" value={formatPKR(s.refundedValue)} note="all refunds on these orders" />
          <Tile label="Cancelled value" value={formatPKR(s.cancelledValue)} note={`${counts.cancelled} orders`} />
          <Tile label="Net sales" value={formatPKR(s.netSales)} note="gross − discounts, non-cancelled" />
          <Tile label="Net delivered sales" value={formatPKR(s.netDeliveredSales)} note={`${counts.earned} orders counted as sales`} />
          <Tile label="Estimated earnings" value={formatPKR(s.profit)} note={`${d.margin.toFixed(1)}% of delivered sales`} strong />
        </s-grid>
        <s-box paddingBlockStart="base">
          <s-paragraph>
            <s-text type="strong">Estimated earnings</s-text> = Net delivered sales {formatPKR(s.netDeliveredSales)}
            {minus("cogs", "COGS", s.cogs)}
            {minus("shipping", "shipping", s.shipping)}
            {minus("returns", "return charges", s.returnCharges)}
            {minus("codFees", "COD fees", s.codFees)}
            {minus("refunds", "refunds", s.refunds)} = <s-text type="strong">{formatPKR(s.profit)}</s-text>
          </s-paragraph>
          <s-text color="subdued">
            &quot;Counted as sales&quot; = COD orders delivered + Bank Deposit / prepaid orders shipped and not returned. Net delivered sales include the shipping and COD fees the customer paid. Courier charges include RTO parcels (a real loss).
            {s.estimatedCharges ? ` ${s.estimatedCharges} shipment charges are estimates from your default rates.` : ""}
          </s-text>
        </s-box>
      </s-section>

      <s-section heading="Payments received vs pending">
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(180px, 1fr))" gap="base">
          <Tile label="COD delivered" value={formatPKR(d.cod.deliveredValue)} note={`${d.cod.deliveredOrders} orders`} />
          <Tile label="COD received" value={formatPKR(d.cod.receivedValue)} note="courier has paid you" />
          <Tile label="COD pending" value={formatPKR(d.cod.pendingValue)} note={`${d.cod.pendingOrders} delivered orders, cash still with courier`} strong />
          <Tile label="Bank Deposit orders" value={formatPKR(d.bank.value)} note={`${d.bank.orders} orders (not cancelled)`} />
          <Tile label="Bank Deposit received" value={formatPKR(d.bank.receivedValue)} note={`${d.bank.receivedOrders} marked Paid in Shopify`} />
          <Tile label="Bank Deposit pending" value={formatPKR(d.bank.pendingValue)} note={`${d.bank.pendingOrders} not marked Paid yet`} />
        </s-grid>
        <s-box paddingBlockStart="base">
          <s-text color="subdued">
            COD amounts are what the customer pays (courier&apos;s figure, else the order total). &quot;Received&quot; = the courier&apos;s payment API or your
            settlement CSV shows it as paid. See Couriers → Reconciliation for unpaid parcels.
          </s-text>
        </s-box>
      </s-section>

      <s-section heading={`Cancelled orders: ${counts.cancelled} (${formatPKR(s.cancelledValue)})`}>
        {d.cancelReasons.length === 0 ? (
          <s-paragraph>No cancelled orders in this period.</s-paragraph>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Reason (from Shopify)</s-table-header>
              <s-table-header format="numeric">Orders</s-table-header>
              <s-table-header format="currency">Value</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {d.cancelReasons.map((c) => (
                <s-table-row key={c.reason}>
                  <s-table-cell>{c.reason}</s-table-cell>
                  <s-table-cell>{c.orders}</s-table-cell>
                  <s-table-cell>{formatPKR(c.value)}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
        <s-box paddingBlockStart="small-200">
          <s-link href={`/app/orders?status=CANCELLED&from=${range.from}&to=${range.to}`}>See the cancelled orders</s-link>
        </s-box>
      </s-section>

      <s-section heading="Orders and costs">
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(150px, 1fr))" gap="base">
          <Tile label="Placed" value={String(counts.placed)} />
          <Tile label="Fulfilled" value={String(counts.fulfilled)} />
          <Tile label="Delivered" value={String(counts.delivered)} />
          <Tile label="In transit" value={String(counts.inTransit)} />
          <Tile label="Cancelled" value={String(counts.cancelled)} note={formatPKR(s.cancelledValue)} />
          <Tile label="Returned (RTO)" value={String(counts.returned)} />
          <Tile label="Refunded" value={String(counts.refunded)} note={formatPKR(s.refundedValue)} />
        </s-grid>
        <s-box paddingBlockStart="base">
          <s-grid gridTemplateColumns="repeat(auto-fit, minmax(150px, 1fr))" gap="base">
            <Tile label="COGS" value={formatPKR(s.cogs)} />
            <Tile label="Shipping charges" value={formatPKR(s.shipping)} />
            <Tile label="Return charges" value={formatPKR(s.returnCharges)} />
            <Tile label="COD fees" value={formatPKR(s.codFees)} />
            <Tile label="Refunds (counted sales)" value={formatPKR(s.refunds)} />
          </s-grid>
        </s-box>
      </s-section>

      <s-section heading="Daily net sales vs profit">
        <LineChart
          labels={d.daily.map((x) => x.day)}
          series={[
            { name: "Net sales (orders placed)", values: d.daily.map((x) => x.netSales) },
            { name: "Profit", values: d.daily.map((x) => x.profit) },
          ]}
        />
      </s-section>

      <s-section heading="Delivered vs returned (by order date)">
        <LineChart
          labels={d.daily.map((x) => x.day)}
          format={(n) => String(Math.round(n))}
          height={200}
          series={[
            { name: "Delivered", values: d.daily.map((x) => x.delivered) },
            { name: "Returned (RTO)", values: d.daily.map((x) => x.returned) },
          ]}
        />
      </s-section>

      <s-section heading="Courier performance (orders)">
        <StackedBars
          seriesNames={["Delivered", "Returned (RTO)", "Other / in progress"]}
          rows={d.byCourier.map((c) => ({ label: c.label, values: [c.delivered, c.returned, c.orders - c.delivered - c.returned] }))}
        />
      </s-section>

      <s-section heading="By courier" padding="none">
        <GroupTable rows={d.byCourier} first="Courier" showCod />
      </s-section>

      <s-section heading="By city (top 30)" padding="none">
        <GroupTable rows={d.byCity.slice(0, 30)} first="City" />
      </s-section>

      <s-section heading="Best products (gross profit)">
        <ProductTable rows={d.bestProducts} />
      </s-section>
      <s-section heading="Worst products (gross profit)">
        <ProductTable rows={d.worstProducts} />
      </s-section>
      <s-section heading="Most returned products (RTO units)">
        <ProductTable rows={d.mostReturned} showReturns />
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
