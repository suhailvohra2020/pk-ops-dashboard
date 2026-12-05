// Refund line items + Shopify returns, fetched only for orders that have a refund or a return.

import type { Prisma } from "@prisma/client";
import db from "../../db.server";
import { money } from "../../lib/format";
import { guessReasonCategory } from "../../lib/reasons";
import { gql, type AdminClient } from "./graphql.server";
import { ORDER_DETAILS_QUERY } from "./queries";

const CANCEL_REASON_TEXT: Record<string, string> = {
  CUSTOMER: "Order cancelled: customer cancelled",
  INVENTORY: "Order cancelled: out of stock",
  FRAUD: "Order cancelled: suspected fraud",
  DECLINED: "Order cancelled: payment declined",
  STAFF: "Order cancelled: staff error",
  OTHER: "Order cancelled",
};

/** Orders whose refunds/returns need (re)fetching: have refunds or returns, and changed since last fetch. */
function pendingWhere(shop: string): Prisma.OrderWhereInput {
  return {
    shop,
    AND: [
      { OR: [{ refunded: { gt: 0 } }, { returnStatus: { notIn: ["NO_RETURN"] } }] },
      { OR: [{ detailsSyncedAt: null }, { detailsSyncedAt: { lt: db.order.fields.shopifyUpdatedAt } }] },
    ],
  };
}

export async function syncPendingOrderDetails(admin: AdminClient, shop: string, limit = 100): Promise<number> {
  const orders = await db.order.findMany({ where: pendingWhere(shop), select: { id: true }, take: limit });
  let done = 0;
  for (const o of orders) {
    try {
      await syncOrderDetails(admin, o.id);
      done++;
    } catch (err) {
      console.error(`[details] ${o.id} failed`, err);
    }
  }
  return done;
}

export async function orderNeedsDetails(orderId: string): Promise<boolean> {
  const o = await db.order.findUnique({ where: { id: orderId }, select: { shop: true } });
  if (!o) return false;
  return (await db.order.count({ where: { AND: [{ id: orderId }, pendingWhere(o.shop)] } })) > 0;
}

export async function syncOrderDetails(admin: AdminClient, orderId: string): Promise<void> {
  const data = await gql<{ order: any }>(admin, ORDER_DETAILS_QUERY, { id: orderId });
  if (!data.order) return;
  await saveOrderDetails(orderId, data.order);
}

export async function saveOrderDetails(orderId: string, d: any): Promise<void> {
  await db.$transaction(async (tx: Prisma.TransactionClient) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { cancelReason: true, cancelledAt: true } });
    if (!order) return;

    // ----- Shopify returns -----
    const returnReasons = new Map<string, { reasons: string[]; notes: string[] }>();
    for (const r of d.returns?.nodes ?? []) {
      const lines = (r.returnLineItems?.nodes ?? []).filter((l: any) => l?.id);
      const items = lines.map((l: any) => ({
        title: [l.fulfillmentLineItem?.lineItem?.title, l.fulfillmentLineItem?.lineItem?.variantTitle].filter(Boolean).join(" – "),
        quantity: l.quantity,
        reason: l.returnReasonDefinition?.name ?? null,
        note: l.returnReasonNote || l.customerNote || null,
      }));
      const reasons = [...new Set(items.map((i: any) => i.reason).filter(Boolean))] as string[];
      const notes = [...new Set(items.map((i: any) => i.note).filter(Boolean))] as string[];
      returnReasons.set(r.id, { reasons, notes });

      const data = {
        orderId,
        source: "SHOPIFY",
        name: r.name ?? null,
        status: r.status,
        reason: reasons.join(", ") || null,
        reasonNote: notes.join(" | ") || null,
        items: JSON.stringify(items),
        startedAt: new Date(r.createdAt),
        closedAt: r.closedAt ? new Date(r.closedAt) : null,
      };
      await tx.return.upsert({ where: { shopifyReturnId: r.id }, create: { shopifyReturnId: r.id, ...data }, update: data });
    }

    // ----- Refunds -----
    for (const r of d.refunds ?? []) {
      const lines = r.refundLineItems?.nodes ?? [];
      const linked = r.return?.id ? returnReasons.get(r.return.id) : undefined;
      const cancelText = order.cancelledAt ? (CANCEL_REASON_TEXT[order.cancelReason ?? "OTHER"] ?? "Order cancelled") : null;

      const reasonText =
        r.note?.trim() ||
        [linked?.reasons.join(", "), linked?.notes.join(" | ")].filter(Boolean).join(" — ") ||
        cancelText ||
        null;
      const reasonCategory = guessReasonCategory(
        r.note,
        linked?.reasons.join(" "),
        linked?.notes.join(" "),
        cancelText,
      );

      const existing = await tx.refund.findUnique({ where: { id: r.id }, select: { reasonSource: true } });
      const base = {
        orderId,
        createdAt: new Date(r.createdAt),
        amount: money(r.totalRefundedSet?.shopMoney?.amount),
        note: r.note ?? null,
        shopifyReturnId: r.return?.id ?? null,
        restocked: lines.some((l: any) => l.restocked),
      };
      // Never overwrite a reason you edited by hand.
      const auto = existing?.reasonSource === "MANUAL" ? {} : { reasonText, reasonCategory, reasonSource: "AUTO" };
      await tx.refund.upsert({ where: { id: r.id }, create: { id: r.id, ...base, ...auto }, update: { ...base, ...auto } });

      await tx.refundLineItem.deleteMany({ where: { refundId: r.id } });
      if (lines.length) {
        await tx.refundLineItem.createMany({
          data: lines.map((l: any) => ({
            refundId: r.id,
            lineItemId: l.lineItem?.id ?? null,
            title: [l.lineItem?.title, l.lineItem?.variantTitle].filter(Boolean).join(" – ") || "Item",
            sku: l.lineItem?.sku ?? null,
            quantity: l.quantity ?? 0,
            amount: money(l.subtotalSet?.shopMoney?.amount),
            restockType: l.restockType ?? null,
            restocked: !!l.restocked,
          })),
        });
      }
    }

    await tx.order.update({ where: { id: orderId }, data: { detailsSyncedAt: new Date() } });
  });
}
