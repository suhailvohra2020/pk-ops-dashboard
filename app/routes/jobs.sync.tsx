// Optional external trigger for the background jobs (the built-in scheduler normally does this):
//
//   POST https://YOUR-APP-URL/jobs/sync
//   Header:  Authorization: Bearer <CRON_SECRET>
//
// Not inside /app, so it needs no Shopify login; the secret protects it instead.

import crypto from "node:crypto";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { runAllJobs } from "../services/jobs.server";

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
  return Response.json(await runAllJobs());
}

export const action = async ({ request }: ActionFunctionArgs) => handle(request);
export const loader = async ({ request }: LoaderFunctionArgs) => handle(request);
