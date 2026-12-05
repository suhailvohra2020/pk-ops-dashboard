// Shipments: live courier status, stuck/delayed highlighting, manual refresh.  URL: /app/shipments

import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useFetcher, useLoaderData, useLocation } from "react-router";
import type { Prisma } from "@prisma/client";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { containsText } from "../services/search.server";
import { getSettings } from "../services/couriers/accounts.server";
import { refreshDueTracking } from "../services/tracking.server";
import { COURIERS, courierName } from "../lib/couriers";
import { DELIVERY_STATUSES, statusMeta } from "../lib/status";
import { formatDate, formatPKR } from "../lib/format";

const PAGE_SIZE = 50;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const sp = new URL(request.url).searchParams;
  const filters = {
    view: sp.get("view") ?? "stuck", // stuck | active | all
    courier: sp.get("courier") ?? "",
    status: sp.get("status") ?? "",
    q: (sp.get("q") ?? "").trim(),
  };
  const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1);

  const and: Prisma.ShipmentWhereInput[] = [{ order: { shop } }];
  if (filters.view === "stuck") and.push({ isStuck: true });
  if (filters.view === "active") and.push({ status: { notIn: ["DELIVERED", "RETURNED_TO_SHIPPER", "CANCELLED"] } });
  if (filters.courier) and.push({ courierCode: filters.courier });
  if (filters.status) and.push({ status: filters.status });
  if (filters.q) and.push({ OR: [{ trackingNumber: containsText(filters.q) }, { order: { name: containsText(filters.q) } }] });
  const where: Prisma.ShipmentWhereInput = { AND: and };

  const [rows, total, stuckCount, settings] = await Promise.all([
    db.shipment.findMany({
      where,
      orderBy: [{ isStuck: "desc" }, { bookedAt: "asc" }],
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { order: { select: { legacyId: true, name: true, city: true, paymentType: true, total: true, customerName: true } } },
    }),
    db.shipment.count({ where }),
    db.shipment.count({ where: { order: { shop }, isStuck: true } }),
    getSettings(shop),
  ]);

  const now = Date.now();
  return {
    shipments: rows.map((s) => {
      const last = s.lastEventAt ?? s.bookedAt;
      return {
        id: s.id,
        orderLegacyId: s.order.legacyId,
        orderName: s.order.name,
        customerName: s.order.customerName,
        city: s.order.city,
        cod: s.order.paymentType === "COD" ? s.order.total : null,
        courierCode: s.courierCode,
        trackingNumber: s.trackingNumber,
        status: s.status,
        rawStatus: s.rawStatus,
        statusSource: s.statusSource,
        isStuck: s.isStuck,
        bookedAt: s.bookedAt?.toISOString() ?? null,
        daysSinceUpdate: last ? Math.floor((now - last.getTime()) / 86_400_000) : null,
        lastCheckedAt: s.lastCheckedAt?.toISOString() ?? null,
        lastError: s.lastError,
      };
    }),
    total,
    stuckCount,
    page,
    pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    filters,
    stuckDays: settings.stuckDays,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  // Manual refresh: up to 50 oldest-checked shipments not checked in the last 10 minutes.
  return refreshDueTracking(session.shop, { limit: 50, minAgeMinutes: 10 });
};

function pageHref(search: string, page: number) {
  const sp = new URLSearchParams(search);
  sp.set("page", String(page));
  return `/app/shipments?${sp.toString()}`;
}

export default function Shipments() {
  const { shipments, total, stuckCount, page, pageCount, filters, stuckDays } = useLoaderData<typeof loader>();
  const location = useLocation();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  useEffect(() => {
    const d = fetcher.data;
    if (!d) return;
    const skipped = d.skippedCouriers.length ? ` (not enabled: ${d.skippedCouriers.join(", ")})` : "";
    shopify.toast.show(`Checked ${d.checked}, updated ${d.updated}, failed ${d.failed}${skipped}`, { isError: d.failed > 0 });
  }, [fetcher.data, shopify]);

  return (
    <s-page heading="Shipments" inlineSize="large">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={() => fetcher.submit({}, { method: "POST" })}
        {...(fetcher.state !== "idle" ? { loading: true } : {})}
      >
        Refresh tracking
      </s-button>

      {stuckCount > 0 ? (
        <s-banner tone="warning" heading={`${stuckCount} stuck shipment${stuckCount === 1 ? "" : "s"}`}>
          No courier update for {stuckDays}+ days. Follow up with the courier or the customer.
        </s-banner>
      ) : null}

      <s-section heading="Filters">
        <Form method="get" action="/app/shipments">
          <s-grid gridTemplateColumns="repeat(auto-fit, minmax(170px, 1fr))" gap="base" alignItems="end">
            <s-select name="view" label="Show" value={filters.view}>
              <s-option value="stuck">Stuck only</s-option>
              <s-option value="active">Not delivered yet</s-option>
              <s-option value="all">All shipments</s-option>
            </s-select>
            <s-select name="courier" label="Courier" value={filters.courier}>
              <s-option value="">All couriers</s-option>
              {COURIERS.map((c) => (
                <s-option key={c.code} value={c.code}>
                  {c.name}
                </s-option>
              ))}
              <s-option value="unknown">Other / unknown</s-option>
            </s-select>
            <s-select name="status" label="Status" value={filters.status}>
              <s-option value="">All statuses</s-option>
              {DELIVERY_STATUSES.filter((s) => s !== "UNFULFILLED").map((s) => (
                <s-option key={s} value={s}>
                  {statusMeta(s).label}
                </s-option>
              ))}
            </s-select>
            <s-text-field name="q" label="Tracking or order #" value={filters.q} />
            <s-button type="submit" variant="primary">
              Apply
            </s-button>
          </s-grid>
        </Form>
      </s-section>

      <s-section heading={`${total.toLocaleString()} shipments`} padding="none">
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Order</s-table-header>
            <s-table-header>Courier</s-table-header>
            <s-table-header>Tracking #</s-table-header>
            <s-table-header listSlot="secondary">Status</s-table-header>
            <s-table-header>Courier says</s-table-header>
            <s-table-header format="numeric">Days since update</s-table-header>
            <s-table-header>Booked</s-table-header>
            <s-table-header>City</s-table-header>
            <s-table-header format="currency">COD</s-table-header>
            <s-table-header>Last checked</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {shipments.map((s) => {
              const st = statusMeta(s.status);
              return (
                <s-table-row key={s.id}>
                  <s-table-cell>
                    <s-link href={`/app/orders/${s.orderLegacyId}`}>{s.orderName}</s-link>
                  </s-table-cell>
                  <s-table-cell>{courierName(s.courierCode)}</s-table-cell>
                  <s-table-cell>{s.trackingNumber}</s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small-300">
                      <s-badge tone={st.tone}>{st.label}</s-badge>
                      {s.isStuck ? <s-badge tone="critical">Stuck</s-badge> : null}
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    {s.statusSource === "COURIER" ? (s.rawStatus ?? "—") : "Not tracked yet"}
                    {s.lastError ? ` ⚠ ${s.lastError}` : ""}
                  </s-table-cell>
                  <s-table-cell>{s.daysSinceUpdate ?? "—"}</s-table-cell>
                  <s-table-cell>{formatDate(s.bookedAt)}</s-table-cell>
                  <s-table-cell>{s.city ?? "—"}</s-table-cell>
                  <s-table-cell>{s.cod === null ? "Prepaid" : formatPKR(s.cod)}</s-table-cell>
                  <s-table-cell>{formatDate(s.lastCheckedAt, true)}</s-table-cell>
                </s-table-row>
              );
            })}
          </s-table-body>
        </s-table>
        {shipments.length === 0 ? (
          <s-box padding="base">
            <s-paragraph>{filters.view === "stuck" ? "No stuck shipments 🎉" : "No shipments match these filters."}</s-paragraph>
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
