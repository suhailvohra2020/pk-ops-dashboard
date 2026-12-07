// GET /app/table-export?table=orders|shipments|refunds|returns&<same filters as the page>  -> CSV download

import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { exportRows, toCsv } from "../services/tables.server";
import { pkDay } from "../lib/format";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const sp = new URL(request.url).searchParams;
  const result = await exportRows(sp.get("table") ?? "", session.shop, sp);
  if (!result) return new Response("Unknown table", { status: 400 });
  return new Response(toCsv(result.rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${result.name}-${pkDay(0)}.csv"`,
    },
  });
};
