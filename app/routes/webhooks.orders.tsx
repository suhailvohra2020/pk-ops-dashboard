// Handles: orders/create, orders/updated, orders/cancelled, orders/delete,
//          fulfillments/create, fulfillments/update, refunds/create, returns/*
//
// authenticate.webhook() verifies the HMAC signature and rejects fake requests.
// Instead of trusting the webhook body, we re-fetch the order from the GraphQL API.
// That way duplicate or out-of-order webhooks can't corrupt data.

import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { refreshOrder } from "../services/shopify/orderSync.server";
import { gql, type AdminClient } from "../services/shopify/graphql.server";

const RETURN_ORDER_QUERY = `#graphql
  query ReturnOrder($id: ID!) {
    node(id: $id) { ... on Return { order { id } } }
  }
`;

/** Work out which order a webhook is about. */
async function orderGidFor(topic: string, p: any, admin: AdminClient): Promise<string | null> {
  if (p?.order_id) return `gid://shopify/Order/${p.order_id}`; // fulfillments/*, refunds/*
  if (topic.startsWith("returns/")) {
    // Return payloads: the main id is the RETURN's id, not the order's.
    if (p?.order?.admin_graphql_api_id) return p.order.admin_graphql_api_id;
    if (p?.order?.id) return `gid://shopify/Order/${p.order.id}`;
    const returnGid = p?.admin_graphql_api_id ?? (p?.id ? `gid://shopify/Return/${p.id}` : null);
    if (!returnGid) return null;
    const data = await gql<{ node: { order?: { id: string } } | null }>(admin, RETURN_ORDER_QUERY, { id: returnGid });
    return data.node?.order?.id ?? null;
  }
  return p?.admin_graphql_api_id ?? (p?.id ? `gid://shopify/Order/${p.id}` : null); // orders/*
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload, admin } = await authenticate.webhook(request);
  const t = String(topic).toLowerCase().replace("_", "/"); // "ORDERS_CREATE" -> "orders/create"
  const p = payload as any;

  if (t === "orders/delete") {
    if (p?.id) await db.order.deleteMany({ where: { id: `gid://shopify/Order/${p.id}` } });
    return new Response();
  }

  if (!admin) {
    console.warn(`[webhook] ${topic} for ${shop}: no admin session; skipped`);
    return new Response();
  }

  // Answer Shopify right away (it expects a reply within 5 seconds), then do the work.
  // If this fails, the scheduled sync will pick the order up anyway.
  void (async () => {
    const orderGid = await orderGidFor(t, p, admin);
    if (!orderGid) {
      console.warn(`[webhook] ${topic} for ${shop}: could not find the order id; skipped`);
      return;
    }
    await refreshOrder(admin, shop, orderGid);
  })().catch((err) => console.error(`[webhook] ${topic} failed`, err));

  return new Response();
};
