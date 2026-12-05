// Handles: orders/create, orders/updated, orders/cancelled, orders/delete,
//          fulfillments/create, fulfillments/update, refunds/create
//
// authenticate.webhook() verifies the HMAC signature and rejects fake requests.
// Instead of trusting the webhook body, we re-fetch the order from the GraphQL API.
// That way duplicate or out-of-order webhooks can't corrupt data.

import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { refreshOrder } from "../services/shopify/orderSync.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload, admin } = await authenticate.webhook(request);
  const t = String(topic).toLowerCase().replace("_", "/"); // "ORDERS_CREATE" -> "orders/create"
  const p = payload as any;

  if (t === "orders/delete") {
    if (p?.id) await db.order.deleteMany({ where: { id: `gid://shopify/Order/${p.id}` } });
    return new Response();
  }

  // Order payloads have their own id; fulfillment/refund payloads have order_id.
  const orderGid = p?.order_id
    ? `gid://shopify/Order/${p.order_id}`
    : (p?.admin_graphql_api_id as string | undefined);

  if (!admin || !orderGid) {
    console.warn(`[webhook] ${topic} for ${shop}: no admin session or order id; skipped`);
    return new Response();
  }

  // Answer Shopify right away (it expects a reply within 5 seconds), then do the work.
  // If this fails, the scheduled sync will pick the order up anyway.
  void refreshOrder(admin, shop, orderGid).catch((err) =>
    console.error(`[webhook] ${topic} ${orderGid} failed`, err),
  );

  return new Response();
};
