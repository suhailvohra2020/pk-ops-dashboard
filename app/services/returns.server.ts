// Courier returns (RTO = returned to origin/shipper).
// Created automatically from shipments whose courier status is "Return in transit" or "Returned (RTO)".

import db from "../db.server";

const RTO_STATUSES = ["RETURN_IN_TRANSIT", "RETURNED_TO_SHIPPER"];

/** Create/update a Return row for every RTO shipment. Safe to run any time. */
export async function syncRtoReturns(shop: string): Promise<number> {
  const shipments = await db.shipment.findMany({
    where: { order: { shop }, status: { in: RTO_STATUSES } },
    include: {
      events: { orderBy: { at: "asc" } },
      order: { select: { lineItems: { select: { title: true, variantTitle: true, quantity: true } } } },
    },
  });

  for (const s of shipments) {
    // The reason is usually the last failed-delivery attempt before the parcel started going back.
    const firstReturnEvent = s.events.find((e) => RTO_STATUSES.includes(e.status));
    const beforeReturn = firstReturnEvent ? s.events.filter((e) => e.at <= firstReturnEvent.at) : s.events;
    const failed = [...beforeReturn].reverse().find((e) => e.status === "DELIVERY_FAILED");
    const reason = failed ? (failed.reason ?? failed.rawStatus) : null;
    const returnedEvent = s.status === "RETURNED_TO_SHIPPER" ? [...s.events].reverse().find((e) => e.status === "RETURNED_TO_SHIPPER") : null;

    const items = s.order.lineItems.map((li) => ({
      title: [li.title, li.variantTitle].filter(Boolean).join(" – "),
      quantity: li.quantity,
      reason: null,
      note: null,
    }));

    const data = {
      orderId: s.orderId,
      source: "COURIER_RTO",
      status: s.status,
      reason: reason ?? "No reason given by courier",
      reasonNote: s.rawStatus,
      items: JSON.stringify(items),
      startedAt: firstReturnEvent?.at ?? s.lastEventAt ?? s.updatedAt,
      closedAt: returnedEvent?.at ?? (s.status === "RETURNED_TO_SHIPPER" ? (s.lastEventAt ?? new Date()) : null),
    };
    await db.return.upsert({ where: { shipmentId: s.id }, create: { shipmentId: s.id, ...data }, update: data });
  }
  return shipments.length;
}
