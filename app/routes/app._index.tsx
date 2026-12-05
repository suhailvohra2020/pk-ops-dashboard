// Home page (replaces the template demo). Stage 5 turns this into the financial summary.

import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { SyncCard } from "../components/SyncCard";
import { getSyncInfo } from "../services/syncInfo.server";
import { formatPKR } from "../lib/format";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const since30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const where30 = { shop, createdAt: { gte: since30 } };

  const [orders30, cod30, sales30, unfulfilled, inTransit, delivered30, sync] = await Promise.all([
    db.order.count({ where: where30 }),
    db.order.count({ where: { ...where30, paymentType: "COD" } }),
    db.order.aggregate({ where: { ...where30, cancelledAt: null }, _sum: { total: true } }),
    db.order.count({ where: { shop, deliveryStatus: "UNFULFILLED", cancelledAt: null } }),
    db.order.count({
      where: { shop, deliveryStatus: { in: ["BOOKED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY"] } },
    }),
    db.order.count({ where: { ...where30, deliveryStatus: "DELIVERED" } }),
    getSyncInfo(shop),
  ]);

  return {
    stats: { orders30, cod30, sales30: sales30._sum.total ?? 0, unfulfilled, inTransit, delivered30 },
    sync,
  };
};

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <s-box padding="base" borderWidth="base" borderRadius="base">
      <s-stack direction="block" gap="small-300">
        <s-text color="subdued">{label}</s-text>
        <s-heading>{String(value)}</s-heading>
      </s-stack>
    </s-box>
  );
}

export default function Home() {
  const { stats, sync } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Order & courier dashboard">
      <s-button slot="primary-action" href="/app/finance">Finance & profit</s-button>
      <s-button slot="secondary-actions" href="/app/orders">View orders</s-button>
      <s-section heading="Last 30 days">
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(160px, 1fr))" gap="base">
          <Stat label="Orders" value={stats.orders30} />
          <Stat label="COD orders" value={stats.cod30} />
          <Stat label="Order value (not cancelled)" value={formatPKR(stats.sales30)} />
          <Stat label="Delivered" value={stats.delivered30} />
          <Stat label="Unfulfilled now" value={stats.unfulfilled} />
          <Stat label="In transit now" value={stats.inTransit} />
        </s-grid>
      </s-section>
      <SyncCard sync={sync} />
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
