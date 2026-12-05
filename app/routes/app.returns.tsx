// Returns: customer returns from Shopify + courier RTO, linked to orders, with restock + refund info.  URL: /app/returns

import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useFetcher, useLoaderData, useLocation } from "react-router";
import type { Prisma } from "@prisma/client";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { syncRtoReturns } from "../services/returns.server";
import { courierName } from "../lib/couriers";
import { statusMeta } from "../lib/status";
import { dateRangeFromParams, formatDate, formatPKR } from "../lib/format";

const PAGE_SIZE = 50;

const SHOPIFY_STATUS: Record<string, { label: string; tone: "info" | "success" | "warning" | "critical" | "neutral" }> = {
  REQUESTED: { label: "Requested", tone: "warning" },
  OPEN: { label: "Open", tone: "info" },
  CLOSED: { label: "Closed", tone: "success" },
  DECLINED: { label: "Declined", tone: "neutral" },
  CANCELED: { label: "Cancelled", tone: "neutral" },
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  await syncRtoReturns(shop); // make sure every RTO shipment has a return row

  const sp = new URL(request.url).searchParams;
  const range = dateRangeFromParams(sp, 90);
  const source = sp.get("source") ?? "";
  const pending = sp.get("pending") === "1";
  const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1);

  const inRange: Prisma.ReturnWhereInput = { order: { shop }, startedAt: { gte: range.gte, lte: range.lte } };
  const and: Prisma.ReturnWhereInput[] = [inRange];
  if (source) and.push({ source });
  if (pending) and.push({ source: "COURIER_RTO", receivedBack: false });
  const where: Prisma.ReturnWhereInput = { AND: and };

  const shipmentsInRange: Prisma.ShipmentWhereInput = { order: { shop }, bookedAt: { gte: range.gte, lte: range.lte } };

  const [rows, count, bySource, rtoNotReceived, shipped, rtoShipped] = await Promise.all([
    db.return.findMany({
      where,
      orderBy: { startedAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        order: {
          select: {
            legacyId: true,
            name: true,
            paymentType: true,
            total: true,
            refunded: true,
            customerName: true,
            city: true,
            refunds: { select: { amount: true, restocked: true, shopifyReturnId: true } },
          },
        },
        shipment: { select: { courierCode: true, trackingNumber: true } },
      },
    }),
    db.return.count({ where }),
    db.return.groupBy({ by: ["source"], where: inRange, _count: { _all: true } }),
    db.return.count({ where: { order: { shop }, source: "COURIER_RTO", status: "RETURNED_TO_SHIPPER", receivedBack: false } }),
    db.shipment.count({ where: shipmentsInRange }),
    db.shipment.count({ where: { ...shipmentsInRange, status: { in: ["RETURN_IN_TRANSIT", "RETURNED_TO_SHIPPER"] } } }),
  ]);

  return {
    range: { from: range.from, to: range.to },
    filters: { source, pending },
    summary: {
      customerReturns: bySource.find((b) => b.source === "SHOPIFY")?._count._all ?? 0,
      rto: bySource.find((b) => b.source === "COURIER_RTO")?._count._all ?? 0,
      rtoNotReceived,
      shipped,
      rtoRate: shipped > 0 ? (rtoShipped / shipped) * 100 : 0,
    },
    returns: rows.map((r) => {
      const linkedRefunds =
        r.source === "SHOPIFY" ? r.order.refunds.filter((f) => f.shopifyReturnId === r.shopifyReturnId) : r.order.refunds;
      const refundAmount = linkedRefunds.reduce((s, f) => s + f.amount, 0);
      return {
        id: r.id,
        source: r.source,
        name: r.name,
        status: r.status,
        reason: r.reason,
        reasonNote: r.reasonNote,
        items: (JSON.parse(r.items ?? "[]") as { title: string; quantity: number }[]).map((i) => `${i.quantity}× ${i.title}`),
        startedAt: r.startedAt.toISOString(),
        closedAt: r.closedAt?.toISOString() ?? null,
        orderLegacyId: r.order.legacyId,
        orderName: r.order.name,
        customerName: r.order.customerName,
        city: r.order.city,
        paymentType: r.order.paymentType,
        orderTotal: r.order.total,
        courierCode: r.shipment?.courierCode ?? null,
        trackingNumber: r.shipment?.trackingNumber ?? null,
        restocked: r.source === "SHOPIFY" ? linkedRefunds.some((f) => f.restocked) : r.restockedManual,
        receivedBack: r.receivedBack,
        refundAmount,
      };
    }),
    count,
    page,
    pageCount: Math.max(1, Math.ceil(count / PAGE_SIZE)),
  };
};

// Toggle "received back" / "restocked" for courier returns (Shopify doesn't know about these).
export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const id = String(form.get("returnId") ?? "");
  const field = String(form.get("field") ?? "");
  const value = form.get("value") === "true";
  if (field !== "receivedBack" && field !== "restockedManual") return { ok: false };
  const res = await db.return.updateMany({
    where: { id, source: "COURIER_RTO", order: { shop: session.shop } },
    data: { [field]: value },
  });
  return { ok: res.count === 1 };
};

function pageHref(search: string, page: number) {
  const sp = new URLSearchParams(search);
  sp.set("page", String(page));
  return `/app/returns?${sp.toString()}`;
}

function Toggle({ returnId, field, value, label }: { returnId: string; field: string; value: boolean; label: string }) {
  const fetcher = useFetcher();
  const busy = fetcher.state !== "idle";
  return (
    <s-button
      variant={value ? "secondary" : "primary"}
      onClick={() => fetcher.submit({ returnId, field, value: String(!value) }, { method: "POST" })}
      {...(busy ? { loading: true } : {})}
    >
      {value ? `Undo: ${label}` : label}
    </s-button>
  );
}

export default function Returns() {
  const { range, filters, summary, returns, count, page, pageCount } = useLoaderData<typeof loader>();
  const location = useLocation();

  return (
    <s-page heading="Returns" inlineSize="large">
      {summary.rtoNotReceived > 0 ? (
        <s-banner tone="warning" heading={`${summary.rtoNotReceived} RTO parcel(s) not confirmed as received`}>
          The courier says these were returned to you. Check them in and mark them received, so nothing goes missing.{" "}
          <s-link href="/app/returns?pending=1">Show them</s-link>
        </s-banner>
      ) : null}

      <s-section heading="Filters">
        <Form method="get" action="/app/returns">
          <s-grid gridTemplateColumns="repeat(auto-fit, minmax(170px, 1fr))" gap="base" alignItems="end">
            <s-date-field name="from" label="From" value={range.from} />
            <s-date-field name="to" label="To" value={range.to} />
            <s-select name="source" label="Type" value={filters.source}>
              <s-option value="">All returns</s-option>
              <s-option value="COURIER_RTO">Courier RTO</s-option>
              <s-option value="SHOPIFY">Customer returns (Shopify)</s-option>
            </s-select>
            <s-button type="submit" variant="primary">
              Apply
            </s-button>
          </s-grid>
        </Form>
      </s-section>

      <s-section heading={`Summary: ${formatDate(range.from)} – ${formatDate(range.to)}`}>
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(180px, 1fr))" gap="base">
          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-text color="subdued">Courier RTO</s-text>
            <s-heading>{summary.rto}</s-heading>
          </s-box>
          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-text color="subdued">RTO rate</s-text>
            <s-heading>{summary.rtoRate.toFixed(1)}%</s-heading>
            <s-text color="subdued">of {summary.shipped} shipments booked in range</s-text>
          </s-box>
          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-text color="subdued">Customer returns</s-text>
            <s-heading>{summary.customerReturns}</s-heading>
          </s-box>
        </s-grid>
      </s-section>

      <s-section heading={`${count} returns`} padding="none">
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Order</s-table-header>
            <s-table-header>Type</s-table-header>
            <s-table-header listSlot="secondary">Status</s-table-header>
            <s-table-header>Started</s-table-header>
            <s-table-header>Reason</s-table-header>
            <s-table-header>Items</s-table-header>
            <s-table-header>Restocked</s-table-header>
            <s-table-header format="currency">Refund issued</s-table-header>
            <s-table-header>Actions</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {returns.map((r) => {
              const st =
                r.source === "SHOPIFY"
                  ? (SHOPIFY_STATUS[r.status] ?? { label: r.status, tone: "neutral" as const })
                  : statusMeta(r.status);
              return (
                <s-table-row key={r.id}>
                  <s-table-cell>
                    <s-link href={`/app/orders/${r.orderLegacyId}`}>{r.orderName}</s-link>
                    <s-text color="subdued">
                      {" "}
                      {r.customerName ?? ""}
                      {r.city ? `, ${r.city}` : ""} · {r.paymentType} {formatPKR(r.orderTotal)}
                    </s-text>
                  </s-table-cell>
                  <s-table-cell>
                    {r.source === "SHOPIFY" ? `Customer return${r.name ? ` ${r.name}` : ""}` : `RTO · ${courierName(r.courierCode)} ${r.trackingNumber ?? ""}`}
                  </s-table-cell>
                  <s-table-cell>
                    <s-badge tone={st.tone}>{st.label}</s-badge>
                  </s-table-cell>
                  <s-table-cell>
                    {formatDate(r.startedAt)}
                    {r.closedAt ? ` → ${formatDate(r.closedAt)}` : ""}
                  </s-table-cell>
                  <s-table-cell>
                    {r.reason ?? "—"}
                    {r.reasonNote && r.source === "SHOPIFY" ? ` — "${r.reasonNote}"` : ""}
                  </s-table-cell>
                  <s-table-cell>{r.items.join(", ") || "—"}</s-table-cell>
                  <s-table-cell>
                    {r.restocked ? <s-badge tone="success">Yes</s-badge> : <s-badge>No</s-badge>}
                    {r.source === "COURIER_RTO" ? (r.receivedBack ? <s-badge tone="success">Received</s-badge> : <s-badge tone="warning">Not received</s-badge>) : null}
                  </s-table-cell>
                  <s-table-cell>{r.refundAmount > 0 ? formatPKR(r.refundAmount) : "None"}</s-table-cell>
                  <s-table-cell>
                    {r.source === "COURIER_RTO" ? (
                      <s-stack direction="block" gap="small-300">
                        <Toggle returnId={r.id} field="receivedBack" value={r.receivedBack} label="Mark received" />
                        <Toggle returnId={r.id} field="restockedManual" value={r.restocked} label="Mark restocked" />
                      </s-stack>
                    ) : (
                      <s-text color="subdued">Manage in Shopify</s-text>
                    )}
                  </s-table-cell>
                </s-table-row>
              );
            })}
          </s-table-body>
        </s-table>
        {returns.length === 0 ? (
          <s-box padding="base">
            <s-paragraph>No returns match these filters.</s-paragraph>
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
