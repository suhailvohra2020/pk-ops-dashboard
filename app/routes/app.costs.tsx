// Product costs (COGS): sync from Shopify "Cost per item", edit per variant, CSV import/export.  URL: /app/costs

import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useFetcher, useLoaderData, useLocation, useNavigation } from "react-router";
import type { Prisma } from "@prisma/client";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { containsText } from "../services/search.server";
import { importCostsCsv, syncShopifyCosts } from "../services/costs.server";
import { downloadFile } from "../lib/download";
import { formatPKR } from "../lib/format";

const PAGE_SIZE = 50;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const sp = new URL(request.url).searchParams;
  const q = (sp.get("q") ?? "").trim();
  const missing = sp.get("missing") === "1";
  const page = Math.max(1, parseInt(sp.get("page") ?? "1", 10) || 1);

  const and: Prisma.ProductCostWhereInput[] = [{ shop }];
  if (q) and.push({ OR: [{ productTitle: containsText(q) }, { sku: containsText(q) }, { variantTitle: containsText(q) }] });
  if (missing) and.push({ manualCost: null, shopifyCost: null });
  const where = { AND: and };

  const [rows, count, total, withoutCost] = await Promise.all([
    db.productCost.findMany({ where, orderBy: [{ productTitle: "asc" }, { variantTitle: "asc" }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
    db.productCost.count({ where }),
    db.productCost.count({ where: { shop } }),
    db.productCost.count({ where: { shop, manualCost: null, shopifyCost: null } }),
  ]);
  return {
    variants: rows.map((r) => ({
      variantId: r.variantId,
      productTitle: r.productTitle,
      variantTitle: r.variantTitle,
      sku: r.sku,
      shopifyCost: r.shopifyCost,
      manualCost: r.manualCost,
    })),
    count,
    total,
    withoutCost,
    q,
    missing,
    page,
    pageCount: Math.max(1, Math.ceil(count / PAGE_SIZE)),
  };
};

type ActionData = { ok: boolean; message: string };

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionData> => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  try {
    if (intent === "sync") {
      const n = await syncShopifyCosts(admin, shop);
      return { ok: true, message: `Synced ${n} variants from Shopify` };
    }
    if (intent === "save") {
      const variantId = String(form.get("variantId") ?? "");
      const raw = String(form.get("cost") ?? "").trim();
      const cost = raw === "" ? null : Number(raw);
      if (cost !== null && (!Number.isFinite(cost) || cost < 0)) return { ok: false, message: "Enter a valid cost" };
      await db.productCost.updateMany({ where: { shop, variantId }, data: { manualCost: cost } });
      return { ok: true, message: "Cost saved" };
    }
    if (intent === "import") {
      const file = form.get("file");
      if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose a CSV file" };
      if (file.size > 5 * 1024 * 1024) return { ok: false, message: "File is larger than 5 MB" };
      const res = await importCostsCsv(shop, await file.text());
      return {
        ok: res.notFound.length === 0,
        message: `Updated ${res.updated} variants.${res.notFound.length ? ` Not found: ${res.notFound.slice(0, 15).join(", ")}${res.notFound.length > 15 ? "…" : ""}` : ""}`,
      };
    }
  } catch (err: any) {
    return { ok: false, message: String(err?.message ?? err) };
  }
  return { ok: false, message: "Unknown action" };
};

function CostEditor({ variantId, manualCost }: { variantId: string; manualCost: number | null }) {
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  useEffect(() => {
    if (fetcher.data) shopify.toast.show(fetcher.data.message, { isError: !fetcher.data.ok });
  }, [fetcher.data, shopify]);
  return (
    <fetcher.Form method="post">
      <input type="hidden" name="intent" value="save" />
      <input type="hidden" name="variantId" value={variantId} />
      <s-stack direction="inline" gap="small-300" alignItems="center">
        <s-number-field
          name="cost"
          label="Your cost"
          labelAccessibilityVisibility="exclusive"
          value={manualCost === null ? "" : String(manualCost)}
          min={0}
          step={0.01}
          placeholder="Use Shopify cost"
        />
        <s-button type="submit" {...(fetcher.state !== "idle" ? { loading: true } : {})}>
          Save
        </s-button>
      </s-stack>
    </fetcher.Form>
  );
}

export default function Costs() {
  const { variants, count, total, withoutCost, q, missing, page, pageCount } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const busy = useNavigation().state !== "idle";
  const location = useLocation();
  const shopify = useAppBridge();
  const pageHref = (p: number) => {
    const sp = new URLSearchParams(location.search);
    sp.set("page", String(p));
    return `/app/costs?${sp.toString()}`;
  };

  return (
    <s-page heading="Product costs (COGS)" inlineSize="large">
      <s-button
        slot="secondary-actions"
        onClick={() => downloadFile("/app/costs-export", "product-costs.csv").catch((e) => shopify.toast.show(String(e), { isError: true }))}
      >
        Export CSV / template
      </s-button>

      {result ? (
        <s-banner tone={result.ok ? "success" : "warning"} heading={result.ok ? "Done" : "Check this"}>
          {result.message}
        </s-banner>
      ) : null}
      {total === 0 ? (
        <s-banner tone="info" heading="No products yet">
          Click &quot;Sync from Shopify&quot; to load your products and their Shopify &quot;Cost per item&quot;.
        </s-banner>
      ) : withoutCost > 0 ? (
        <s-banner tone="warning" heading={`${withoutCost} of ${total} variants have no cost`}>
          Profit for these products will be overstated. <s-link href="/app/costs?missing=1">Show them</s-link>
        </s-banner>
      ) : null}

      <s-section heading="Load costs">
        <s-stack direction="block" gap="base">
          <Form method="post">
            <input type="hidden" name="intent" value="sync" />
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-button type="submit" variant="primary" {...(busy ? { loading: true } : {})}>
                Sync from Shopify
              </s-button>
              <s-text color="subdued">Loads all variants and Shopify&apos;s &quot;Cost per item&quot;. Your own costs are kept.</s-text>
            </s-stack>
          </Form>
          <Form method="post" encType="multipart/form-data">
            <input type="hidden" name="intent" value="import" />
            <s-stack direction="inline" gap="base" alignItems="center">
              <input type="file" name="file" accept=".csv,text/csv" />
              <s-button type="submit" {...(busy ? { loading: true } : {})}>
                Import costs CSV
              </s-button>
              <s-text color="subdued">Columns: variant_id or sku, and cost. Export first to get a ready-made template.</s-text>
            </s-stack>
          </Form>
        </s-stack>
      </s-section>

      <s-section heading={`${count} variants`} padding="none">
        <s-box padding="base">
          <Form method="get" action="/app/costs">
            <s-stack direction="inline" gap="base" alignItems="end">
              <s-text-field name="q" label="Search product, variant or SKU" value={q} />
              <s-select name="missing" label="Show" value={missing ? "1" : ""}>
                <s-option value="">All variants</s-option>
                <s-option value="1">Without any cost</s-option>
              </s-select>
              <s-button type="submit">Search</s-button>
            </s-stack>
          </Form>
        </s-box>
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Product</s-table-header>
            <s-table-header>SKU</s-table-header>
            <s-table-header format="currency">Shopify cost</s-table-header>
            <s-table-header>Your cost (wins if set)</s-table-header>
            <s-table-header format="currency">Cost used</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {variants.map((v) => {
              const used = v.manualCost ?? v.shopifyCost;
              return (
                <s-table-row key={v.variantId}>
                  <s-table-cell>
                    {v.productTitle}
                    {v.variantTitle ? ` – ${v.variantTitle}` : ""}
                  </s-table-cell>
                  <s-table-cell>{v.sku ?? "—"}</s-table-cell>
                  <s-table-cell>{v.shopifyCost === null ? "—" : formatPKR(v.shopifyCost)}</s-table-cell>
                  <s-table-cell>
                    <CostEditor variantId={v.variantId} manualCost={v.manualCost} />
                  </s-table-cell>
                  <s-table-cell>{used === null ? <s-badge tone="warning">Missing</s-badge> : formatPKR(used)}</s-table-cell>
                </s-table-row>
              );
            })}
          </s-table-body>
        </s-table>
        <s-box padding="base">
          <s-stack direction="inline" gap="base" alignItems="center">
            {page > 1 ? <s-button href={pageHref(page - 1)}>← Previous</s-button> : null}
            <s-text>
              Page {page} of {pageCount}
            </s-text>
            {page < pageCount ? <s-button href={pageHref(page + 1)}>Next →</s-button> : null}
          </s-stack>
        </s-box>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
