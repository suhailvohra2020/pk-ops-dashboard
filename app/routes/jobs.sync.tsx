// Scheduled background sync, called by your host's cron (e.g. every 15 minutes):
//
//   POST https://YOUR-APP-URL/jobs/sync
//   Header:  Authorization: Bearer <CRON_SECRET>
//
// Not inside /app, so it needs no Shopify login; the secret protects it instead.

import crypto from "node:crypto";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { unauthenticated } from "../shopify.server";
import { runSync } from "../services/shopify/sync.server";
import { refreshDueTracking } from "../services/tracking.server";
import { refreshDuePayments } from "../services/payments.server";

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false; // refuse if not configured
  const given = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function handle(request: Request) {
  if (!authorized(request)) return new Response("Unauthorized", { status: 401 });

  const shops = await db.session.findMany({
    where: { isOnline: false },
    select: { shop: true },
    distinct: ["shop"],
  });

  const results: unknown[] = [];
  for (const { shop } of shops) {
    try {
      const { admin } = await unauthenticated.admin(shop);
      const sync = await runSync(admin, shop);
      const tracking = await refreshDueTracking(shop, { limit: 200, minAgeMinutes: 120 });
      const payments = await refreshDuePayments(shop, { limit: 100, minAgeHours: 12 });
      results.push({ shop, sync, tracking, payments });
    } catch (err: any) {
      results.push({ shop, status: "error", message: String(err?.message ?? err) });
    }
  }
  return Response.json({ ranAt: new Date().toISOString(), results });
}

export const action = async ({ request }: ActionFunctionArgs) => handle(request);
export const loader = async ({ request }: LoaderFunctionArgs) => handle(request);
