// Order detail page.  URL: /app/orders/<numeric order id>

import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { useEffect } from "react";
import { useAppBridge } from "@shopify/app-bridge-react";
import { refreshOrder } from "../services/shopify/orderSync.server";
import { refreshShipment } from "../services/tracking.server";
import { refreshShipmentPayment } from "../services/payments.server";
import { courierName } from "../lib/couriers";
import { statusMeta } from "../lib/status";
import { reasonLabel } from "../lib/reasons";
import { paymentMeta } from "../lib/payments";
import { formatDate, formatPKR } from "../lib/format";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const order = await db.order.findUnique({
    where: { shop_legacyId: { shop: session.shop, legacyId: String(params.id) } },
    include: {
      lineItems: true,
      shipments: { include: { events: { orderBy: { at: "desc" } } }, orderBy: { bookedAt: "desc" } },
      refunds: { orderBy: { createdAt: "desc" }, include: { lineItems: true } },
      returns: { orderBy: { startedAt: "desc" } },
    },
  });
  if (!order) throw new Response("Order not found", { status: 404 });

  // Convert dates to strings for the browser.
  return {
    order: {
      ...order,
      createdAt: order.createdAt.toISOString(),
      cancelledAt: order.cancelledAt?.toISOString() ?? null,
      address: order.address ? (JSON.parse(order.address) as Record<string, string | null>) : null,
      shipments: order.shipments.map((s) => ({
        id: s.id,
        courierCode: s.courierCode,
        trackingNumber: s.trackingNumber,
        trackingCompany: s.trackingCompany,
        trackingUrl: s.trackingUrl,
        status: s.status,
        rawStatus: s.rawStatus,
        statusSource: s.statusSource,
        bookedAt: s.bookedAt?.toISOString() ?? null,
        deliveredAt: s.deliveredAt?.toISOString() ?? null,
        lastCheckedAt: s.lastCheckedAt?.toISOString() ?? null,
        lastError: s.lastError,
        isStuck: s.isStuck,
        codAmount: s.codAmount,
        codPaid: s.codPaid,
        codPaidAmount: s.codPaidAmount,
        codPaidAt: s.codPaidAt?.toISOString() ?? null,
        paymentRef: s.paymentRef,
        shippingCharge: s.shippingCharge,
        returnCharge: s.returnCharge,
        chargeSource: s.chargeSource,
        events: s.events.map((e) => ({
          id: e.id,
          at: e.at.toISOString(),
          status: e.status,
          rawStatus: e.rawStatus,
          location: e.location,
          reason: e.reason,
        })),
      })),
      refunds: order.refunds.map((r) => ({
        id: r.id,
        createdAt: r.createdAt.toISOString(),
        amount: r.amount,
        note: r.note,
        reasonCategory: r.reasonCategory,
        reasonText: r.reasonText,
        restocked: r.restocked,
        items: r.lineItems.map((li) => `${li.quantity}× ${li.title}${li.restocked ? " (restocked)" : ""}`),
      })),
      returns: order.returns.map((r) => ({
        id: r.id,
        source: r.source,
        name: r.name,
        status: r.status,
        reason: r.reason,
        reasonNote: r.reasonNote,
        startedAt: r.startedAt.toISOString(),
        receivedBack: r.receivedBack,
      })),
    },
  };
};

// Buttons on this page: "Refresh from Shopify" and per-shipment "Refresh tracking".
export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const form = await request.formData();
  if (form.get("intent") === "track") {
    return refreshShipment(session.shop, String(form.get("shipmentId")));
  }
  if (form.get("intent") === "payment") {
    return refreshShipmentPayment(session.shop, String(form.get("shipmentId")));
  }
  await refreshOrder(admin, session.shop, `gid://shopify/Order/${params.id}`);
  return { ok: true, message: "Order refreshed from Shopify" };
};

export default function OrderDetail() {
  const { order } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const st = statusMeta(order.deliveryStatus);

  useEffect(() => {
    const d = fetcher.data;
    if (d?.message) shopify.toast.show(d.message, { isError: !d.ok });
  }, [fetcher.data, shopify]);
  const a = order.address;

  return (
    <s-page heading={`Order ${order.name}`} inlineSize="large">
      <s-link slot="breadcrumb-actions" href="/app/orders">
        Orders
      </s-link>
      <s-button
        slot="primary-action"
        onClick={() => fetcher.submit({}, { method: "POST" })}
        {...(fetcher.state !== "idle" ? { loading: true } : {})}
      >
        Refresh from Shopify
      </s-button>

      <s-section heading="Summary">
        <s-stack direction="inline" gap="base">
          <s-badge tone={st.tone}>{st.label}</s-badge>
          <s-badge tone={paymentMeta(order.paymentType).tone}>{paymentMeta(order.paymentType).label}</s-badge>
          {order.cancelledAt ? <s-badge tone="critical">Cancelled {formatDate(order.cancelledAt)}</s-badge> : null}
          <s-text>Placed {formatDate(order.createdAt, true)}</s-text>
          <s-text>Payment: {order.financialStatus ?? "—"}</s-text>
          <s-text>Fulfillment: {order.fulfillmentStatus ?? "—"}</s-text>
        </s-stack>
      </s-section>

      <s-section heading="Line items" padding="none">
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Product</s-table-header>
            <s-table-header>SKU</s-table-header>
            <s-table-header format="numeric">Qty</s-table-header>
            <s-table-header format="numeric">Qty now</s-table-header>
            <s-table-header format="currency">Unit price</s-table-header>
            <s-table-header format="currency">Discount</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {order.lineItems.map((li) => (
              <s-table-row key={li.id}>
                <s-table-cell>
                  {li.title}
                  {li.variantTitle ? ` – ${li.variantTitle}` : ""}
                </s-table-cell>
                <s-table-cell>{li.sku || "—"}</s-table-cell>
                <s-table-cell>{li.quantity}</s-table-cell>
                <s-table-cell>{li.currentQuantity}</s-table-cell>
                <s-table-cell>{formatPKR(li.unitPrice)}</s-table-cell>
                <s-table-cell>{formatPKR(li.totalDiscount)}</s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
        <s-box padding="base">
          <s-stack direction="block" gap="small-300">
            <s-text>Subtotal: {formatPKR(order.subtotal)}</s-text>
            <s-text>Discounts: −{formatPKR(order.discounts)}</s-text>
            <s-text>Shipping charged to customer: {formatPKR(order.shippingCharged)}</s-text>
            <s-text type="strong">Total: {formatPKR(order.total)}</s-text>
            {order.refunded > 0 ? <s-text tone="critical">Refunded: −{formatPKR(order.refunded)}</s-text> : null}
            <s-text>Current total (after edits/refunds): {formatPKR(order.currentTotal)}</s-text>
          </s-stack>
        </s-box>
      </s-section>

      <s-section slot="aside" heading="Customer">
        <s-stack direction="block" gap="small-300">
          <s-text type="strong">{order.customerName ?? "—"}</s-text>
          <s-text>{order.phone ?? "No phone"}</s-text>
          {a ? (
            <>
              <s-text>{[a.address1, a.address2].filter(Boolean).join(", ")}</s-text>
              <s-text>{[a.city, a.province, a.zip].filter(Boolean).join(", ")}</s-text>
            </>
          ) : (
            <s-text color="subdued">No shipping address</s-text>
          )}
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Notes">
        <s-paragraph>{order.note || "No order note."}</s-paragraph>
        {order.tags ? <s-paragraph>Tags: {order.tags}</s-paragraph> : null}
      </s-section>

      <s-section heading="Shipments">
        {order.shipments.length === 0 ? (
          <s-paragraph>No tracking number on this order yet.</s-paragraph>
        ) : (
          <s-stack direction="block" gap="base">
            {order.shipments.map((s) => {
              const sm = statusMeta(s.status);
              return (
                <s-box key={s.id} padding="base" borderWidth="base" borderRadius="base">
                  <s-stack direction="block" gap="small-200">
                    <s-stack direction="inline" gap="base" alignItems="center">
                      <s-text type="strong">
                        {courierName(s.courierCode)} · {s.trackingNumber}
                      </s-text>
                      <s-badge tone={sm.tone}>{sm.label}</s-badge>
                      {s.isStuck ? <s-badge tone="critical">Stuck</s-badge> : null}
                      <s-button
                        variant="tertiary"
                        onClick={() => fetcher.submit({ intent: "track", shipmentId: s.id }, { method: "POST" })}
                      >
                        Refresh tracking
                      </s-button>
                      <s-button
                        variant="tertiary"
                        onClick={() => fetcher.submit({ intent: "payment", shipmentId: s.id }, { method: "POST" })}
                      >
                        Refresh payment
                      </s-button>
                      {s.trackingUrl ? (
                        <s-link href={s.trackingUrl} target="_blank">
                          Courier page
                        </s-link>
                      ) : null}
                    </s-stack>
                    <s-text color="subdued">
                      Booked {formatDate(s.bookedAt, true)}
                      {s.deliveredAt ? ` · Delivered ${formatDate(s.deliveredAt, true)}` : ""}
                      {s.statusSource === "SHOPIFY"
                        ? " · status from Shopify (not tracked with the courier yet)"
                        : ` · courier says "${s.rawStatus ?? "—"}" · checked ${formatDate(s.lastCheckedAt, true)}`}
                    </s-text>
                    {s.lastError ? <s-text tone="critical">⚠ {s.lastError}</s-text> : null}
                    <s-text color="subdued">
                      Courier money: COD {s.codAmount === null ? "—" : formatPKR(s.codAmount)} · shipping{" "}
                      {s.shippingCharge === null ? "—" : formatPKR(s.shippingCharge)} · return {s.returnCharge === null ? "—" : formatPKR(s.returnCharge)} ·{" "}
                      {s.codPaid
                        ? `paid to you${s.codPaidAmount !== null ? ` ${formatPKR(s.codPaidAmount)}` : ""}${s.codPaidAt ? ` on ${formatDate(s.codPaidAt)}` : ""}${s.paymentRef ? ` (ref ${s.paymentRef})` : ""}`
                        : "not paid yet"}
                      {s.chargeSource ? ` · source: ${s.chargeSource}` : ""}
                    </s-text>
                    {s.events.length ? (
                      <s-unordered-list>
                        {s.events.map((e) => (
                          <s-list-item key={e.id}>
                            {formatDate(e.at, true)} — {e.rawStatus}
                            {e.location ? ` (${e.location})` : ""}
                            {e.reason ? ` — ${e.reason}` : ""}
                          </s-list-item>
                        ))}
                      </s-unordered-list>
                    ) : null}
                  </s-stack>
                </s-box>
              );
            })}
          </s-stack>
        )}
      </s-section>

      <s-section heading="Refunds">
        {order.refunds.length === 0 ? (
          <s-paragraph>No refunds.</s-paragraph>
        ) : (
          <s-unordered-list>
            {order.refunds.map((r) => (
              <s-list-item key={r.id}>
                {formatDate(r.createdAt, true)} — <s-text type="strong">{formatPKR(r.amount)}</s-text>
                {r.items.length ? ` — ${r.items.join(", ")}` : ""} — <s-badge>{reasonLabel(r.reasonCategory)}</s-badge>{" "}
                {r.reasonText ?? r.note ?? "no reason recorded"}
              </s-list-item>
            ))}
          </s-unordered-list>
        )}
        <s-paragraph>
          <s-link href={`/app/refunds?q=${encodeURIComponent(order.name)}&from=2000-01-01`}>Edit refund reasons</s-link>
        </s-paragraph>
      </s-section>

      <s-section heading="Returns">
        {order.returns.length === 0 ? (
          <s-paragraph>No returns.</s-paragraph>
        ) : (
          <s-unordered-list>
            {order.returns.map((r) => (
              <s-list-item key={r.id}>
                {formatDate(r.startedAt)} — {r.source === "SHOPIFY" ? `Customer return ${r.name ?? ""}` : "Courier RTO"} ({r.status.replace(/_/g, " ").toLowerCase()})
                {r.reason ? ` — ${r.reason}` : ""}
                {r.reasonNote && r.source === "SHOPIFY" ? ` — "${r.reasonNote}"` : ""}
                {r.source === "COURIER_RTO" ? (r.receivedBack ? " — received back ✓" : " — not yet confirmed received") : ""}
              </s-list-item>
            ))}
          </s-unordered-list>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
