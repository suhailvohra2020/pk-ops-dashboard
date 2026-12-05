// Product costs (COGS): Shopify "Cost per item" + your own costs (manual / CSV). Your own cost wins.

import db from "../db.server";
import { parseAmount } from "./couriers/statusText";
import { gql, type AdminClient } from "./shopify/graphql.server";
import { VARIANT_COSTS_QUERY } from "./shopify/queries";
import { parseCsv } from "./settlementCsv.server";

/** Pull every variant + Shopify cost per item. Keeps your manual costs. */
export async function syncShopifyCosts(admin: AdminClient, shop: string): Promise<number> {
  let after: string | null = null;
  let count = 0;
  do {
    const data: any = await gql(admin, VARIANT_COSTS_QUERY, { after });
    for (const v of data.productVariants.nodes) {
      const shopifyCost = parseAmount(v.inventoryItem?.unitCost?.amount);
      const fields = {
        productTitle: v.product?.title ?? "Product",
        variantTitle: v.title && v.title !== "Default Title" ? v.title : null,
        sku: v.sku || null,
        shopifyCost,
      };
      await db.productCost.upsert({
        where: { shop_variantId: { shop, variantId: v.id } },
        create: { shop, variantId: v.id, ...fields },
        update: fields,
      });
      count++;
    }
    after = data.productVariants.pageInfo.hasNextPage ? data.productVariants.pageInfo.endCursor : null;
  } while (after);
  return count;
}

/** Lookup used by the finance report: variant id first, then SKU. */
export async function loadCostLookup(shop: string) {
  const rows = await db.productCost.findMany({ where: { shop } });
  const byVariant = new Map<string, number>();
  const bySku = new Map<string, number>();
  for (const r of rows) {
    const cost = r.manualCost ?? r.shopifyCost;
    if (cost === null || cost === undefined) continue;
    byVariant.set(r.variantId, cost);
    if (r.sku) bySku.set(r.sku.trim().toUpperCase(), cost);
  }
  return (variantId: string | null, sku: string | null): number | null =>
    (variantId ? byVariant.get(variantId) : undefined) ?? (sku ? bySku.get(sku.trim().toUpperCase()) : undefined) ?? null;
}

/**
 * Import costs from CSV. Needs a cost column plus either a SKU or a variant id column.
 * Header names detected: "sku", "variant id"/"variant_id", "cost"/"unit cost"/"cost per item".
 */
export async function importCostsCsv(shop: string, text: string) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("The file has no data rows.");
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const skuCol = headers.findIndex((h) => /^sku$|variant sku/.test(h));
  const idCol = headers.findIndex((h) => /variant[\s_]*id/.test(h));
  const costCol = headers.findIndex((h) => /cost/.test(h));
  if (costCol < 0 || (skuCol < 0 && idCol < 0)) {
    throw new Error('CSV needs a "cost" column and a "sku" or "variant_id" column. Download the template to see the format.');
  }
  let updated = 0;
  const notFound: string[] = [];
  for (const row of rows.slice(1)) {
    const raw = (row[costCol] ?? "").trim();
    const cost = raw === "" ? null : parseAmount(raw);
    if (raw !== "" && (cost === null || cost < 0)) continue;
    const id = idCol >= 0 ? (row[idCol] ?? "").trim() : "";
    const sku = skuCol >= 0 ? (row[skuCol] ?? "").trim() : "";
    const variantId = id ? (id.startsWith("gid://") ? id : `gid://shopify/ProductVariant/${id}`) : null;
    const where = variantId ? { shop, variantId } : { shop, sku: { equals: sku } };
    if (!variantId && !sku) continue;
    const res = await db.productCost.updateMany({ where, data: { manualCost: cost } });
    if (res.count) updated += res.count;
    else notFound.push(variantId ?? sku);
  }
  return { updated, notFound };
}

export async function costsCsv(shop: string): Promise<string> {
  const rows = await db.productCost.findMany({ where: { shop }, orderBy: [{ productTitle: "asc" }, { variantTitle: "asc" }] });
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // block Excel formula injection
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = ["variant_id,sku,product,variant,shopify_cost,cost"];
  for (const r of rows) {
    lines.push(
      [r.variantId.split("/").pop(), r.sku, r.productTitle, r.variantTitle, r.shopifyCost, r.manualCost].map(esc).join(","),
    );
  }
  return lines.join("\r\n");
}
