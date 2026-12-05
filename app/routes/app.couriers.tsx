// Couriers: per-courier shipments, COD collected/paid/outstanding, charges, net receivable.  URL: /app/couriers

import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { computeCourierReport } from "../services/courierStats.server";
import { refreshDuePayments } from "../services/payments.server";
import { dateRangeFromParams, formatDate, formatPKR } from "../lib/format";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const range = dateRangeFromParams(new URL(request.url).searchParams, 30);
  const report = await computeCourierReport(session.shop, range.gte, range.lte);
  const all = report.couriers.reduce(
    (a, c) => ({
      codCollected: a.codCollected + c.codCollected,
      netReceivable: a.netReceivable + c.netReceivable,
      paid: a.paid + c.paid,
      outstanding: a.outstanding + c.outstanding,
    }),
    { codCollected: 0, netReceivable: 0, paid: 0, outstanding: 0 },
  );
  return { range: { from: range.from, to: range.to }, couriers: report.couriers, all, issueCount: report.issues.length };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  return refreshDuePayments(session.shop, { limit: 50, minAgeHours: 0.25 });
};

export default function Couriers() {
  const { range, couriers, all, issueCount } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  useEffect(() => {
    const d = fetcher.data;
    if (d) shopify.toast.show(`Checked ${d.checked} parcels, updated ${d.updated}, failed ${d.failed}`, { isError: d.failed > 0 });
  }, [fetcher.data, shopify]);

  const rows: [string, (c: (typeof couriers)[number]) => string][] = [
    ["Shipments booked", (c) => String(c.shipments)],
    ["Delivered", (c) => String(c.delivered)],
    ["In transit", (c) => String(c.inTransit)],
    ["Delivery failed (pending)", (c) => String(c.failed)],
    ["Returned (RTO)", (c) => String(c.returned)],
    ["Delivery success rate", (c) => `${c.deliveryRate.toFixed(1)}%`],
    ["COD collected", (c) => formatPKR(c.codCollected)],
    ["− Shipping charges", (c) => formatPKR(c.shippingCharges)],
    ["− Return charges", (c) => formatPKR(c.returnCharges)],
    ["− COD fees", (c) => formatPKR(c.codFees)],
    ["= Net amount you should receive", (c) => formatPKR(c.netReceivable)],
    ["Already paid to you", (c) => formatPKR(c.paid)],
    ["Outstanding (still with courier)", (c) => formatPKR(c.outstanding)],
    ["Delivered COD parcels not paid", (c) => String(c.unpaidCodParcels)],
    ["Charges estimated from defaults", (c) => String(c.estimatedCharges)],
  ];

  return (
    <s-page heading="Couriers" inlineSize="large">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={() => fetcher.submit({}, { method: "POST" })}
        {...(fetcher.state !== "idle" ? { loading: true } : {})}
      >
        Refresh payments
      </s-button>
      <s-button slot="secondary-actions" href="/app/reconciliation">
        Reconciliation ({issueCount})
      </s-button>

      <s-section heading="Date range (by booking date)">
        <Form method="get" action="/app/couriers">
          <s-stack direction="inline" gap="base" alignItems="end">
            <s-date-field name="from" label="From" value={range.from} />
            <s-date-field name="to" label="To" value={range.to} />
            <s-button type="submit" variant="primary">
              Apply
            </s-button>
          </s-stack>
        </Form>
      </s-section>

      <s-section heading={`All couriers: ${formatDate(range.from)} – ${formatDate(range.to)}`}>
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(180px, 1fr))" gap="base">
          {(
            [
              ["COD collected", all.codCollected],
              ["Net receivable", all.netReceivable],
              ["Paid to you", all.paid],
              ["Outstanding with couriers", all.outstanding],
            ] as const
          ).map(([label, value]) => (
            <s-box key={label} padding="base" borderWidth="base" borderRadius="base">
              <s-text color="subdued">{label}</s-text>
              <s-heading>{formatPKR(value)}</s-heading>
            </s-box>
          ))}
        </s-grid>
      </s-section>

      <s-section heading="By courier" padding="none">
        {couriers.length === 0 ? (
          <s-box padding="base">
            <s-paragraph>No shipments booked in this period.</s-paragraph>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary"> </s-table-header>
              {couriers.map((c) => (
                <s-table-header key={c.code} format="numeric">
                  {c.name}
                </s-table-header>
              ))}
            </s-table-header-row>
            <s-table-body>
              {rows.map(([label, fn]) => (
                <s-table-row key={label}>
                  <s-table-cell>{label.startsWith("=") || label.startsWith("Outstanding") ? <s-text type="strong">{label}</s-text> : label}</s-table-cell>
                  {couriers.map((c) => (
                    <s-table-cell key={c.code}>{fn(c)}</s-table-cell>
                  ))}
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section heading="How these numbers work">
        <s-unordered-list>
          <s-list-item>COD collected = COD value of delivered COD parcels (courier&apos;s figure if known, else the Shopify order total).</s-list-item>
          <s-list-item>Charges come from the courier API or your settlement CSV; when missing, your default rates in Settings are used (counted in &quot;estimated&quot;).</s-list-item>
          <s-list-item>Net receivable = COD collected − shipping − return charges − COD fees. Outstanding = net receivable − already paid.</s-list-item>
          <s-list-item>Payments come from the TCS Payment Status API and PostEx Payment Status API, or a settlement CSV (Reconciliation page).</s-list-item>
        </s-unordered-list>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
