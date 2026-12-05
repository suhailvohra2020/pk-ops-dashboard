// Turns Shopify order data into rows in our database.
// Every path (webhook, "Sync now", scheduled sync, bulk import) ends up in upsertOrder(),
// so the data always looks the same no matter how it arrived.

import type { Prisma } from "@prisma/client";
import db from "../../db.server";
import { detectCourier } from "../../lib/couriers";
import { money, normalizeCity, phoneDigits } from "../../lib/format";
import { fromShopifyFulfillmentStatus } from "../../lib/status";
import { gql, type AdminClient } from "./graphql.server";
import { ORDERS_PAGE_QUERY, ORDER_BY_ID_QUERY } from "./queries";
import { orderNeedsDetails, syncOrderDetails } from "./orderDetails.server";

const COD_PATTERN = /cash\s*on\s*delivery|\bcod\b/i;

export function paymentTypeFrom(gateways: string[] | null | undefined): "COD" | "PREPAID" {
  return (gateways ?? []).some((g) => COD_PATTERN.test(g)) ? "COD" : "PREPAID";
}

function amt(set: any): number {
  return money(set?.shopMoney?.amount);
}

/** Save one order (and its line items, shipments and refunds). Safe to call repeatedly. */
export async function upsertOrder(shop: string, o: any, lineItems: any[]): Promise<void> {
  const addr = o.shippingAddress ?? null;
  const phone = addr?.phone || o.phone || null;
  const orderNumber = parseInt(String(o.name).replace(/\D/g, ""), 10) || 0;

  const orderData = {
    shop,
    legacyId: String(o.legacyResourceId),
    name: o.name,
    orderNumber,
    createdAt: new Date(o.createdAt),
    shopifyUpdatedAt: new Date(o.updatedAt),
    processedAt: o.processedAt ? new Date(o.processedAt) : null,
    cancelledAt: o.cancelledAt ? new Date(o.cancelledAt) : null,
    cancelReason: o.cancelReason ?? null,
    closedAt: o.closedAt ? new Date(o.closedAt) : null,
    financialStatus: o.displayFinancialStatus ?? null,
    fulfillmentStatus: o.displayFulfillmentStatus ?? null,
    returnStatus: o.returnStatus ?? null,
    paymentType: paymentTypeFrom(o.paymentGatewayNames),
    gateways: (o.paymentGatewayNames ?? []).join(", "),
    customerName: o.customer?.displayName || addr?.name || null,
    phone,
    phoneDigits: phoneDigits(phone),
    city: normalizeCity(addr?.city),
    province: addr?.province ?? null,
    address: addr ? JSON.stringify(addr) : null,
    currency: o.subtotalPriceSet?.shopMoney?.currencyCode ?? "PKR",
    subtotal: amt(o.subtotalPriceSet),
    discounts: amt(o.totalDiscountsSet),
    shippingCharged: amt(o.totalShippingPriceSet),
    tax: amt(o.totalTaxSet),
    total: amt(o.totalPriceSet),
    currentTotal: amt(o.currentTotalPriceSet),
    refunded: amt(o.totalRefundedSet),
    note: o.note ?? null,
    tags: Array.isArray(o.tags) ? o.tags.join(", ") : (o.tags ?? null),
  };

  await db.$transaction(async (tx: Prisma.TransactionClient) => {
    await tx.order.upsert({
      where: { id: o.id },
      create: { id: o.id, ...orderData },
      update: orderData,
    });

    // Line items: replace all (simplest way to handle order edits).
    await tx.lineItem.deleteMany({ where: { orderId: o.id } });
    if (lineItems.length) {
      await tx.lineItem.createMany({
        data: lineItems.map((li) => ({
          id: li.id,
          orderId: o.id,
          variantId: li.variant?.id ?? null,
          productId: li.product?.id ?? null,
          title: li.title,
          variantTitle: li.variantTitle ?? null,
          sku: li.sku ?? null,
          quantity: li.quantity ?? 0,
          currentQuantity: li.currentQuantity ?? li.quantity ?? 0,
          unitPrice: amt(li.originalUnitPriceSet),
          totalDiscount: amt(li.totalDiscountSet),
        })),
      });
    }

    // Shipments: one per tracking number found on the fulfillments.
    const seenTracking: string[] = [];
    for (const f of o.fulfillments ?? []) {
      const shopifyStatus = fromShopifyFulfillmentStatus(f.displayStatus);
      for (const t of f.trackingInfo ?? []) {
        const trackingNumber = String(t?.number ?? "").trim();
        if (!trackingNumber) continue;
        seenTracking.push(trackingNumber);
        const existing = await tx.shipment.findUnique({
          where: { orderId_trackingNumber: { orderId: o.id, trackingNumber } },
        });
        const base = {
          courierCode: detectCourier(t.company, t.url),
          trackingCompany: t.company ?? null,
          trackingUrl: t.url ?? null,
          fulfillmentId: f.id,
          bookedAt: f.createdAt ? new Date(f.createdAt) : null,
        };
        if (!existing) {
          await tx.shipment.create({
            data: {
              orderId: o.id,
              trackingNumber,
              ...base,
              status: shopifyStatus,
              rawStatus: f.displayStatus ?? null,
              deliveredAt: f.deliveredAt ? new Date(f.deliveredAt) : null,
            },
          });
        } else if (existing.statusSource === "COURIER") {
          // Courier tracking (Stage 2) is the source of truth; only refresh the Shopify-side fields.
          await tx.shipment.update({ where: { id: existing.id }, data: base });
        } else {
          await tx.shipment.update({
            where: { id: existing.id },
            data: {
              ...base,
              status: shopifyStatus,
              rawStatus: f.displayStatus ?? null,
              deliveredAt: f.deliveredAt ? new Date(f.deliveredAt) : existing.deliveredAt,
            },
          });
        }
      }
    }

    // Tracking numbers that were removed or changed in Shopify: delete their old shipment rows.
    await tx.shipment.deleteMany({ where: { orderId: o.id, trackingNumber: { notIn: seenTracking } } });

    // Refunds: keep any reason you entered manually (Stage 3); only refresh Shopify fields.
    for (const r of o.refunds ?? []) {
      const data = {
        orderId: o.id,
        createdAt: new Date(r.createdAt),
        amount: amt(r.totalRefundedSet),
        note: r.note ?? null,
      };
      await tx.refund.upsert({ where: { id: r.id }, create: { id: r.id, ...data }, update: data });
    }

    await refreshOrderDeliveryFields(tx, o.id);
  });
}

/** Copy the latest shipment's courier/tracking/status onto the order row (used by filters). */
export async function refreshOrderDeliveryFields(tx: Prisma.TransactionClient, orderId: string): Promise<void> {
  const order = await tx.order.findUnique({ where: { id: orderId }, select: { cancelledAt: true } });
  if (!order) return;
  const latest = await tx.shipment.findFirst({
    where: { orderId },
    orderBy: [{ bookedAt: "desc" }, { createdAt: "desc" }],
  });
  let deliveryStatus = latest?.status ?? "UNFULFILLED";
  if (order.cancelledAt && (!latest || latest.status === "BOOKED")) deliveryStatus = "CANCELLED";
  await tx.order.update({
    where: { id: orderId },
    data: {
      courierCode: latest?.courierCode ?? null,
      trackingNumber: latest?.trackingNumber ?? null,
      deliveryStatus,
    },
  });
}

/** Re-fetch one order from Shopify and save it (used by webhooks). */
export async function refreshOrder(admin: AdminClient, shop: string, orderGid: string): Promise<void> {
  const data = await gql<{ order: any }>(admin, ORDER_BY_ID_QUERY, { id: orderGid });
  if (!data.order) {
    // Deleted in Shopify (or not visible to the app).
    await db.order.deleteMany({ where: { id: orderGid } });
    return;
  }
  await upsertOrder(shop, data.order, data.order.lineItems?.nodes ?? []);
  if (await orderNeedsDetails(orderGid)) await syncOrderDetails(admin, orderGid);
}

/** Fetch every order updated after `since` and save it. Returns how many were saved. */
export async function syncOrdersUpdatedSince(admin: AdminClient, shop: string, since: Date): Promise<number> {
  // 2-minute overlap so nothing slips between runs.
  const from = new Date(since.getTime() - 2 * 60 * 1000).toISOString();
  let after: string | null = null;
  let count = 0;
  do {
    const data: any = await gql(admin, ORDERS_PAGE_QUERY, {
      first: 10,
      after,
      query: `updated_at:>='${from}'`,
    });
    for (const node of data.orders.nodes) {
      await upsertOrder(shop, node, node.lineItems?.nodes ?? []);
      count++;
    }
    after = data.orders.pageInfo.hasNextPage ? data.orders.pageInfo.endCursor : null;
  } while (after);
  return count;
}
