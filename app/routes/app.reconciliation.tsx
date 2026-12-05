// Reconciliation: courier vs Shopify mismatches + settlement CSV import.  URL: /app/reconciliation

import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { computeCourierReport } from "../services/courierStats.server";
import { applyImport, createPreview, parseCsv } from "../services/settlementCsv.server";
import { CSV_FIELDS } from "../lib/settlementFields";
import { ADAPTERS } from "../services/couriers/registry.server";
import { courierName } from "../lib/couriers";
import { dateRangeFromParams, formatDate, formatPKR } from "../lib/format";

const MAX_BYTES = 5 * 1024 * 1024;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const sp = new URL(request.url).searchParams;
  const range = dateRangeFromParams(sp, 60);
  const type = sp.get("type") ?? "";
  const [report, imports] = await Promise.all([
    computeCourierReport(session.shop, range.gte, range.lte),
    db.settlementImport.findMany({
      where: { shop: session.shop, status: "APPLIED" },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, courierCode: true, fileName: true, rows: true, matched: true, createdAt: true },
    }),
  ]);
  const counts: Record<string, number> = {};
  for (const i of report.issues) counts[i.type] = (counts[i.type] ?? 0) + 1;
  return {
    range: { from: range.from, to: range.to },
    type,
    counts,
    issues: (type ? report.issues.filter((i) => i.type === type) : report.issues).slice(0, 300),
    totalIssues: report.issues.length,
    paymentDueDays: report.paymentDueDays,
    couriers: Object.values(ADAPTERS).map((a) => ({ code: a.code, name: a.name })),
    imports: imports.map((i) => ({ ...i, createdAt: i.createdAt.toISOString() })),
  };
};

type ActionData =
  | { kind: "preview"; importId: string; fileName: string; courier: string; headers: string[]; sample: string[][]; mapping: string[]; rows: number }
  | { kind: "applied"; rows: number; matched: number; unmatched: string[] }
  | { kind: "error"; message: string };

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionData> => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  try {
    if (intent === "upload") {
      const file = form.get("file");
      const courier = String(form.get("courier") ?? "");
      if (!(file instanceof File) || file.size === 0) return { kind: "error", message: "Choose a CSV file" };
      if (file.size > MAX_BYTES) return { kind: "error", message: "File is larger than 5 MB. Split it into smaller date ranges." };
      if (!ADAPTERS[courier]) return { kind: "error", message: "Choose the courier this report is from" };
      const text = await file.text();
      const imp = await createPreview(session.shop, courier, file.name, text);
      const rows = parseCsv(text);
      return {
        kind: "preview",
        importId: imp.id,
        fileName: file.name,
        courier,
        headers: rows[0],
        sample: rows.slice(1, 6),
        mapping: JSON.parse(imp.mapping ?? "[]"),
        rows: imp.rows,
      };
    }
    if (intent === "apply") {
      const importId = String(form.get("importId") ?? "");
      const count = parseInt(String(form.get("columns") ?? "0"), 10) || 0;
      const mapping = Array.from({ length: count }, (_, i) => String(form.get(`map_${i}`) ?? ""));
      const res = await applyImport(session.shop, importId, mapping);
      return { kind: "applied", ...res };
    }
  } catch (err: any) {
    return { kind: "error", message: String(err?.message ?? err) };
  }
  return { kind: "error", message: "Unknown action" };
};

const TYPE_LABELS: Record<string, string> = {
  DELIVERED_NOT_PAID: "Delivered but not paid",
  COD_AMOUNT_MISMATCH: "COD amount differs",
  PAID_NOT_DELIVERED: "Paid but not delivered",
  STATUS_CONFLICT: "Courier records disagree",
  DELIVERED_BUT_CANCELLED: "Delivered, cancelled in Shopify",
  SHOPIFY_NOT_MARKED_PAID: "Mark as paid in Shopify",
  RTO_BUT_PAID: "Returned, Shopify shows paid",
};

export default function Reconciliation() {
  const { range, type, counts, issues, totalIssues, paymentDueDays, couriers, imports } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const busy = useNavigation().state !== "idle";

  return (
    <s-page heading="Courier reconciliation" inlineSize="large">
      <s-link slot="breadcrumb-actions" href="/app/couriers">
        Couriers
      </s-link>

      {result?.kind === "error" ? (
        <s-banner tone="critical" heading="Problem">
          {result.message}
        </s-banner>
      ) : null}
      {result?.kind === "applied" ? (
        <s-banner tone={result.unmatched.length ? "warning" : "success"} heading="Settlement imported">
          {result.matched} of {result.rows} rows matched a shipment.
          {result.unmatched.length ? ` Not found in Shopify: ${result.unmatched.slice(0, 20).join(", ")}${result.unmatched.length > 20 ? "…" : ""}` : ""}
        </s-banner>
      ) : null}

      <s-section heading="Filters">
        <Form method="get" action="/app/reconciliation">
          <s-grid gridTemplateColumns="repeat(auto-fit, minmax(170px, 1fr))" gap="base" alignItems="end">
            <s-date-field name="from" label="Booked from" value={range.from} />
            <s-date-field name="to" label="Booked to" value={range.to} />
            <s-select name="type" label="Problem" value={type}>
              <s-option value="">All problems ({totalIssues})</s-option>
              {Object.entries(TYPE_LABELS).map(([k, label]) => (
                <s-option key={k} value={k}>
                  {label} ({counts[k] ?? 0})
                </s-option>
              ))}
            </s-select>
            <s-button type="submit" variant="primary">
              Apply
            </s-button>
          </s-grid>
        </Form>
      </s-section>

      <s-section heading={`${issues.length} problems`} padding="none">
        {issues.length === 0 ? (
          <s-box padding="base">
            <s-paragraph>No mismatches found 🎉 (delivered COD parcels are flagged if unpaid after {paymentDueDays} days).</s-paragraph>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Problem</s-table-header>
              <s-table-header>Order</s-table-header>
              <s-table-header>Courier</s-table-header>
              <s-table-header>Tracking #</s-table-header>
              <s-table-header>Details</s-table-header>
              <s-table-header format="currency">Amount</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {issues.map((i, idx) => (
                <s-table-row key={`${i.type}-${i.trackingNumber}-${idx}`}>
                  <s-table-cell>
                    <s-badge tone={i.severity === "critical" ? "critical" : i.severity === "warning" ? "warning" : "info"}>{i.title}</s-badge>
                  </s-table-cell>
                  <s-table-cell>
                    <s-link href={`/app/orders/${i.orderLegacyId}`}>{i.orderName}</s-link>
                  </s-table-cell>
                  <s-table-cell>{courierName(i.courierCode)}</s-table-cell>
                  <s-table-cell>{i.trackingNumber}</s-table-cell>
                  <s-table-cell>{i.detail}</s-table-cell>
                  <s-table-cell>{i.amount === null ? "—" : formatPKR(i.amount)}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section heading="Import a courier settlement / payment report (CSV)">
        {result?.kind === "preview" ? (
          <Form method="post">
            <input type="hidden" name="intent" value="apply" />
            <input type="hidden" name="importId" value={result.importId} />
            <input type="hidden" name="columns" value={String(result.headers.length)} />
            <s-stack direction="block" gap="base">
              <s-paragraph>
                <s-text type="strong">{result.fileName}</s-text> ({courierName(result.courier)}, {result.rows} rows). Check what each column means, then
                apply.
              </s-paragraph>
              <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
                {result.headers.map((h, i) => (
                  <s-select key={i} name={`map_${i}`} label={`"${h}"  e.g. ${result.sample[0]?.[i] ?? ""}`} value={result.mapping[i] ?? ""}>
                    <s-option value="">Ignore this column</s-option>
                    {CSV_FIELDS.map((f) => (
                      <s-option key={f.key} value={f.key}>
                        {f.label}
                      </s-option>
                    ))}
                  </s-select>
                ))}
              </s-grid>
              <s-button type="submit" variant="primary" {...(busy ? { loading: true } : {})}>
                Apply to shipments
              </s-button>
            </s-stack>
          </Form>
        ) : (
          <Form method="post" encType="multipart/form-data">
            <input type="hidden" name="intent" value="upload" />
            <s-stack direction="block" gap="base">
              <s-paragraph>
                Upload the payment/settlement report your courier sends (save Excel files as CSV first). Charges and payments in the file override API
                values and defaults.
              </s-paragraph>
              <s-select name="courier" label="Courier">
                {couriers.map((c) => (
                  <s-option key={c.code} value={c.code}>
                    {c.name}
                  </s-option>
                ))}
              </s-select>
              <input type="file" name="file" accept=".csv,text/csv" />
              <s-button type="submit" variant="primary" {...(busy ? { loading: true } : {})}>
                Upload and preview
              </s-button>
            </s-stack>
          </Form>
        )}
        {imports.length ? (
          <s-box paddingBlockStart="base">
            <s-text color="subdued">Recent imports:</s-text>
            <s-unordered-list>
              {imports.map((i) => (
                <s-list-item key={i.id}>
                  {formatDate(i.createdAt, true)} — {courierName(i.courierCode)} — {i.fileName}: {i.matched}/{i.rows} matched
                </s-list-item>
              ))}
            </s-unordered-list>
          </s-box>
        ) : null}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
