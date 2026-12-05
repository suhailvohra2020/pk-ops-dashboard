// Refunds: every refund with items + reason, editable reason category, summary + top reasons.  URL: /app/refunds

import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useFetcher, useLoaderData, useLocation } from "react-router";
import type { Prisma } from "@prisma/client";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { containsText } from "../services/search.server";
import { REASON_CATEGORIES, reasonLabel } from "../lib/reasons";
import { dateRangeFromParams, formatDate, formatPKR } from "../lib/format";

const PAGE_SIZE = 50;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const sp = new URL(request.url).searchParams;
  const range = dateRangeFromParams(sp, 30);
  const category = sp.get("category") ?? "";
  const q = (sp.get("q") ?? "").trim();
  const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1);

  const inRange: Prisma.RefundWhereInput = { order: { shop }, createdAt: { gte: range.gte, lte: range.lte } };
  const and: Prisma.RefundWhereInput[] = [inRange];
  if (category === "none") and.push({ reasonCategory: null });
  else if (category) and.push({ reasonCategory: category });
  if (q) and.push({ order: { name: containsText(q) } });
  const where: Prisma.RefundWhereInput = { AND: and };

  const ordersInRange: Prisma.OrderWhereInput = { shop, createdAt: { gte: range.gte, lte: range.lte } };

  const [rows, count, totals, byReason, refundedOrders, orderCount, sales] = await Promise.all([
    db.refund.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: {
        lineItems: { select: { title: true, quantity: true, restocked: true } },
        order: { select: { legacyId: true, name: true, paymentType: true } },
      },
    }),
    db.refund.count({ where }),
    db.refund.aggregate({ where: inRange, _sum: { amount: true }, _count: { _all: true } }),
    db.refund.groupBy({ by: ["reasonCategory"], where: inRange, _sum: { amount: true }, _count: { _all: true } }),
    db.refund.groupBy({ by: ["orderId"], where: { ...inRange, order: { shop, createdAt: { gte: range.gte, lte: range.lte } } } }),
    db.order.count({ where: ordersInRange }),
    db.order.aggregate({ where: { ...ordersInRange, cancelledAt: null }, _sum: { total: true } }),
  ]);

  const totalRefunded = totals._sum.amount ?? 0;
  const grossSales = sales._sum.total ?? 0;

  return {
    range: { from: range.from, to: range.to },
    filters: { category, q },
    summary: {
      totalRefunded,
      refundCount: totals._count._all,
      grossSales,
      refundRateValue: grossSales > 0 ? (totalRefunded / grossSales) * 100 : 0,
      orderCount,
      refundedOrderCount: refundedOrders.length,
      refundRateOrders: orderCount > 0 ? (refundedOrders.length / orderCount) * 100 : 0,
    },
    topReasons: byReason
      .map((r) => ({ category: r.reasonCategory, amount: r._sum.amount ?? 0, count: r._count._all }))
      .sort((a, b) => b.amount - a.amount),
    refunds: rows.map((r) => ({
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      amount: r.amount,
      orderLegacyId: r.order.legacyId,
      orderName: r.order.name,
      paymentType: r.order.paymentType,
      items: r.lineItems.map((li) => `${li.quantity}× ${li.title}${li.restocked ? " (restocked)" : ""}`),
      note: r.note,
      reasonText: r.reasonText ?? r.note,
      reasonCategory: r.reasonCategory,
      reasonSource: r.reasonSource,
    })),
    count,
    page,
    pageCount: Math.max(1, Math.ceil(count / PAGE_SIZE)),
  };
};

// Save a manually edited reason. Manual reasons are never overwritten by sync.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const id = String(form.get("refundId") ?? "");
  const category = String(form.get("reasonCategory") ?? "");
  const text = String(form.get("reasonText") ?? "").trim().slice(0, 500);
  const valid = REASON_CATEGORIES.some((c) => c.value === category);
  const res = await db.refund.updateMany({
    where: { id, order: { shop: session.shop } },
    data: { reasonCategory: valid ? category : null, reasonText: text || null, reasonSource: "MANUAL" },
  });
  return { ok: res.count === 1 };
};

function pageHref(search: string, page: number) {
  const sp = new URLSearchParams(search);
  sp.set("page", String(page));
  return `/app/refunds?${sp.toString()}`;
}

function ReasonEditor({ r }: { r: { id: string; reasonCategory: string | null; reasonText: string | null; reasonSource: string | null } }) {
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  useEffect(() => {
    if (fetcher.data) shopify.toast.show(fetcher.data.ok ? "Reason saved" : "Could not save", { isError: !fetcher.data.ok });
  }, [fetcher.data, shopify]);

  return (
    <fetcher.Form method="post">
      <input type="hidden" name="refundId" value={r.id} />
      <s-stack direction="block" gap="small-300">
        <s-select name="reasonCategory" label="Category" labelAccessibilityVisibility="exclusive" value={r.reasonCategory ?? ""}>
          <s-option value="">Uncategorized</s-option>
          {REASON_CATEGORIES.map((c) => (
            <s-option key={c.value} value={c.value}>
              {c.label}
            </s-option>
          ))}
        </s-select>
        <s-text-field name="reasonText" label="Reason" labelAccessibilityVisibility="exclusive" value={r.reasonText ?? ""} placeholder="Reason" />
        <s-stack direction="inline" gap="small-300" alignItems="center">
          <s-button type="submit" variant="secondary" {...(fetcher.state !== "idle" ? { loading: true } : {})}>
            Save
          </s-button>
          {r.reasonSource === "MANUAL" ? <s-badge>Edited by you</s-badge> : r.reasonSource === "AUTO" ? <s-badge tone="info">Auto</s-badge> : null}
        </s-stack>
      </s-stack>
    </fetcher.Form>
  );
}

export default function Refunds() {
  const { range, filters, summary, topReasons, refunds, count, page, pageCount } = useLoaderData<typeof loader>();
  const location = useLocation();
  const pct = (n: number) => `${n.toFixed(1)}%`;

  return (
    <s-page heading="Refunds" inlineSize="large">
      <s-section heading="Filters">
        <Form method="get" action="/app/refunds">
          <s-grid gridTemplateColumns="repeat(auto-fit, minmax(170px, 1fr))" gap="base" alignItems="end">
            <s-date-field name="from" label="From" value={range.from} />
            <s-date-field name="to" label="To" value={range.to} />
            <s-select name="category" label="Reason" value={filters.category}>
              <s-option value="">All reasons</s-option>
              {REASON_CATEGORIES.map((c) => (
                <s-option key={c.value} value={c.value}>
                  {c.label}
                </s-option>
              ))}
              <s-option value="none">Uncategorized</s-option>
            </s-select>
            <s-text-field name="q" label="Order #" value={filters.q} />
            <s-button type="submit" variant="primary">
              Apply
            </s-button>
          </s-grid>
        </Form>
      </s-section>

      <s-section heading={`Summary: ${formatDate(range.from)} – ${formatDate(range.to)}`}>
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(180px, 1fr))" gap="base">
          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-text color="subdued">Total refunded</s-text>
            <s-heading>{formatPKR(summary.totalRefunded)}</s-heading>
            <s-text color="subdued">{summary.refundCount} refunds</s-text>
          </s-box>
          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-text color="subdued">Refund rate (value)</s-text>
            <s-heading>{pct(summary.refundRateValue)}</s-heading>
            <s-text color="subdued">refunded ÷ {formatPKR(summary.grossSales)} sales (non-cancelled orders placed in range)</s-text>
          </s-box>
          <s-box padding="base" borderWidth="base" borderRadius="base">
            <s-text color="subdued">Refund rate (orders)</s-text>
            <s-heading>{pct(summary.refundRateOrders)}</s-heading>
            <s-text color="subdued">
              {summary.refundedOrderCount} of {summary.orderCount} orders placed in range were refunded
            </s-text>
          </s-box>
        </s-grid>
      </s-section>

      <s-section heading="Top refund reasons">
        {topReasons.length === 0 ? (
          <s-paragraph>No refunds in this period.</s-paragraph>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Reason</s-table-header>
              <s-table-header format="numeric">Refunds</s-table-header>
              <s-table-header format="currency">Amount</s-table-header>
              <s-table-header format="numeric">Share</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {topReasons.map((r) => (
                <s-table-row key={r.category ?? "none"}>
                  <s-table-cell>{reasonLabel(r.category)}</s-table-cell>
                  <s-table-cell>{r.count}</s-table-cell>
                  <s-table-cell>{formatPKR(r.amount)}</s-table-cell>
                  <s-table-cell>{pct(summary.totalRefunded > 0 ? (r.amount / summary.totalRefunded) * 100 : 0)}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section heading={`${count} refunds`} padding="none">
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Order</s-table-header>
            <s-table-header>Refund date</s-table-header>
            <s-table-header format="currency">Amount</s-table-header>
            <s-table-header>Items refunded</s-table-header>
            <s-table-header>Shopify refund note</s-table-header>
            <s-table-header>Reason (editable)</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {refunds.map((r) => (
              <s-table-row key={r.id}>
                <s-table-cell>
                  <s-link href={`/app/orders/${r.orderLegacyId}`}>{r.orderName}</s-link> <s-badge>{r.paymentType}</s-badge>
                </s-table-cell>
                <s-table-cell>{formatDate(r.createdAt, true)}</s-table-cell>
                <s-table-cell>{formatPKR(r.amount)}</s-table-cell>
                <s-table-cell>{r.items.length ? r.items.join(", ") : "Amount only (no items)"}</s-table-cell>
                <s-table-cell>{r.note || "No note"}</s-table-cell>
                <s-table-cell>
                  <ReasonEditor r={r} />
                </s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
        {refunds.length === 0 ? (
          <s-box padding="base">
            <s-paragraph>No refunds match these filters.</s-paragraph>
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
