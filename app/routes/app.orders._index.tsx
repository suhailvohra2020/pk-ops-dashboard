// Orders table with filters, search and paging.  URL: /app/orders

import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useLoaderData, useLocation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { ExportCsvButton } from "../components/ExportCsvButton";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { ordersFilter } from "../services/tables.server";
import { SyncCard } from "../components/SyncCard";
import { getSyncInfo } from "../services/syncInfo.server";
import { COURIERS, courierName } from "../lib/couriers";
import { DELIVERY_STATUSES, statusMeta } from "../lib/status";
import { PAYMENT_TYPES, paymentMeta } from "../lib/payments";
import { formatDate, formatPKR } from "../lib/format";

const PAGE_SIZE = 50;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const sp = new URL(request.url).searchParams;

  const { filters, where } = ordersFilter(shop, sp);
  const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1);

  const [rows, total, cityRows, sync] = await Promise.all([
    db.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        legacyId: true,
        name: true,
        createdAt: true,
        customerName: true,
        city: true,
        phone: true,
        paymentType: true,
        total: true,
        fulfillmentStatus: true,
        courierCode: true,
        trackingNumber: true,
        deliveryStatus: true,
        cancelledAt: true,
      },
    }),
    db.order.count({ where }),
    db.order.groupBy({
      by: ["city"],
      where: { shop, city: { not: null } },
      _count: { _all: true },
      orderBy: { _count: { city: "desc" } },
      take: 150,
    }),
    getSyncInfo(shop),
  ]);

  return {
    orders: rows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
      cancelledAt: r.cancelledAt?.toISOString() ?? null,
    })),
    total,
    page,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    filters,
    cities: cityRows
      .map((c) => c.city as string)
      .sort((a, b) => a.localeCompare(b)),
    sync,
  };
};

function pageHref(search: string, page: number) {
  const sp = new URLSearchParams(search);
  sp.set("page", String(page));
  return `/app/orders?${sp.toString()}`;
}

export default function Orders() {
  const { orders, total, page, pageCount, filters, cities, sync } = useLoaderData<typeof loader>();
  const location = useLocation();

  return (
    <s-page heading="Orders" inlineSize="large">
      <ExportCsvButton table="orders" />
      <SyncCard sync={sync} />

      <s-section heading="Filters">
        {/* GET form: filters live in the URL, so you can bookmark/share a filtered view. */}
        <Form method="get" action="/app/orders">
          <s-stack direction="block" gap="base">
            <s-text-field
              name="q"
              label="Search"
              placeholder="Order number, phone, tracking number or customer name"
              value={filters.q}
            />
            <s-grid gridTemplateColumns="repeat(auto-fit, minmax(170px, 1fr))" gap="base">
              <s-date-field name="from" label="From" value={filters.from} />
              <s-date-field name="to" label="To" value={filters.to} />
              <s-select name="courier" label="Courier" value={filters.courier}>
                <s-option value="">All couriers</s-option>
                {COURIERS.map((c) => (
                  <s-option key={c.code} value={c.code}>
                    {c.name}
                  </s-option>
                ))}
                <s-option value="unknown">Other / unknown</s-option>
                <s-option value="none">No tracking yet</s-option>
              </s-select>
              <s-select name="status" label="Delivery status" value={filters.status}>
                <s-option value="">All statuses</s-option>
                {DELIVERY_STATUSES.map((s) => (
                  <s-option key={s} value={s}>
                    {statusMeta(s).label}
                  </s-option>
                ))}
              </s-select>
              <s-select name="payment" label="Payment" value={filters.payment}>
                <s-option value="">All payment methods</s-option>
                {PAYMENT_TYPES.map((p) => (
                  <s-option key={p.value} value={p.value}>
                    {p.label}
                  </s-option>
                ))}
              </s-select>
              <s-select name="city" label="City" value={filters.city}>
                <s-option value="">All cities</s-option>
                {cities.map((c) => (
                  <s-option key={c} value={c}>
                    {c}
                  </s-option>
                ))}
              </s-select>
            </s-grid>
            <s-stack direction="inline" gap="base">
              <s-button type="submit" variant="primary">
                Apply
              </s-button>
              <s-button href="/app/orders" variant="tertiary">
                Clear
              </s-button>
            </s-stack>
          </s-stack>
        </Form>
      </s-section>

      <s-section heading={`${total.toLocaleString()} orders`} padding="none">
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Order</s-table-header>
            <s-table-header>Date</s-table-header>
            <s-table-header>Customer</s-table-header>
            <s-table-header>City</s-table-header>
            <s-table-header>Phone</s-table-header>
            <s-table-header>Payment</s-table-header>
            <s-table-header format="currency">Total</s-table-header>
            <s-table-header>Fulfillment</s-table-header>
            <s-table-header>Courier</s-table-header>
            <s-table-header>Tracking #</s-table-header>
            <s-table-header listSlot="secondary">Delivery status</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {orders.map((o) => {
              const st = statusMeta(o.deliveryStatus);
              return (
                <s-table-row key={o.legacyId}>
                  <s-table-cell>
                    <s-link href={`/app/orders/${o.legacyId}`}>{o.name}</s-link>
                  </s-table-cell>
                  <s-table-cell>{formatDate(o.createdAt)}</s-table-cell>
                  <s-table-cell>{o.customerName ?? "—"}</s-table-cell>
                  <s-table-cell>{o.city ?? "—"}</s-table-cell>
                  <s-table-cell>{o.phone ?? "—"}</s-table-cell>
                  <s-table-cell>
                    <s-badge tone={paymentMeta(o.paymentType).tone}>{paymentMeta(o.paymentType).short}</s-badge>
                  </s-table-cell>
                  <s-table-cell>{formatPKR(o.total)}</s-table-cell>
                  <s-table-cell>{(o.fulfillmentStatus ?? "—").replace(/_/g, " ").toLowerCase()}</s-table-cell>
                  <s-table-cell>{courierName(o.courierCode)}</s-table-cell>
                  <s-table-cell>{o.trackingNumber ?? "—"}</s-table-cell>
                  <s-table-cell>
                    <s-badge tone={st.tone}>{st.label}</s-badge>
                  </s-table-cell>
                </s-table-row>
              );
            })}
          </s-table-body>
        </s-table>
        {orders.length === 0 ? (
          <s-box padding="base">
            <s-paragraph>No orders match these filters.</s-paragraph>
          </s-box>
        ) : null}
        <s-box padding="base">
          <s-stack direction="inline" gap="base" alignItems="center">
            {page > 1 ? <s-button href={pageHref(location.search, page - 1)}>← Previous</s-button> : null}
            <s-text>
              Page {page} of {pageCount}
            </s-text>
            {page < pageCount ? <s-button href={pageHref(location.search, page + 1)}>Next →</s-button> : null}
          </s-stack>
        </s-box>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
