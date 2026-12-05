// GET /app/costs-export -> product costs as CSV (also the import template).

import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { costsCsv } from "../services/costs.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const csv = await costsCsv(session.shop);
  return new Response("﻿" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="product-costs.csv"',
    },
  });
};
