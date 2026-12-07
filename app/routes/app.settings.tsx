// Settings: courier credentials (encrypted), stuck-shipment threshold, tracking window.  URL: /app/settings

import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { ADAPTERS, getAdapter } from "../services/couriers/registry.server";
import {
  getCourierAccount,
  getCourierAccountForForm,
  getSettings,
  saveCourierAccount,
} from "../services/couriers/accounts.server";
import { CourierError } from "../services/couriers/types";
import { statusMeta } from "../lib/status";
import { formatDate } from "../lib/format";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const settings = await getSettings(shop);
  const couriers = await Promise.all(
    Object.values(ADAPTERS).map(async (a) => ({
      code: a.code,
      name: a.name,
      ...(await getCourierAccountForForm(shop, a.code)),
    })),
  );
  const rates = await db.courierAccount.findMany({ where: { shop } });
  return {
    settings: {
      stuckDays: settings.stuckDays,
      trackingWindowDays: settings.trackingWindowDays,
      paymentDueDays: settings.paymentDueDays,
    },
    couriers,
    rates: Object.values(ADAPTERS).map((a) => {
      const r = rates.find((x) => x.code === a.code);
      return {
        code: a.code,
        name: a.name,
        defaultShipping: r?.defaultShipping ?? null,
        defaultReturn: r?.defaultReturn ?? null,
        codFeePercent: r?.codFeePercent ?? null,
        codFeeFlat: r?.codFeeFlat ?? null,
      };
    }),
    encryptionReady: !!process.env.ENCRYPTION_KEY,
  };
};

type ActionResult = {
  ok: boolean;
  message: string;
  test?: {
    found: boolean;
    status: string;
    rawStatus: string | null;
    events: { at: string | null; rawStatus: string; location: string | null }[];
    raw: string;
  };
};

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionResult> => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");

  if (intent === "general") {
    const stuckDays = Math.min(60, Math.max(1, parseInt(String(form.get("stuckDays")), 10) || 4));
    const trackingWindowDays = Math.min(730, Math.max(7, parseInt(String(form.get("trackingWindowDays")), 10) || 60));
    const paymentDueDays = Math.min(90, Math.max(1, parseInt(String(form.get("paymentDueDays")), 10) || 7));
    await db.appSettings.upsert({
      where: { shop },
      create: { shop, stuckDays, trackingWindowDays, paymentDueDays },
      update: { stuckDays, trackingWindowDays, paymentDueDays },
    });
    return { ok: true, message: "Settings saved" };
  }

  if (intent === "rates") {
    const num = (k: string) => {
      const v = String(form.get(k) ?? "").trim();
      if (v === "") return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    const code = String(form.get("courier") ?? "");
    if (!getAdapter(code)) return { ok: false, message: "Unknown courier" };
    const data = {
      defaultShipping: num("defaultShipping"),
      defaultReturn: num("defaultReturn"),
      codFeePercent: num("codFeePercent"),
      codFeeFlat: num("codFeeFlat"),
    };
    await db.courierAccount.upsert({ where: { shop_code: { shop, code } }, create: { shop, code, ...data }, update: data });
    return { ok: true, message: "Default rates saved" };
  }

  const code = String(form.get("courier") ?? "");
  const adapter = getAdapter(code);
  if (!adapter) return { ok: false, message: "Unknown courier" };

  if (intent === "saveCourier") {
    const input: Record<string, string> = {};
    for (const f of adapter.credentialFields) input[f.key] = String(form.get(f.key) ?? "");
    const enabled = form.get("enabled") === "on" || form.get("enabled") === "true";
    try {
      await saveCourierAccount(shop, code, enabled, input);
    } catch (err: any) {
      return { ok: false, message: String(err?.message ?? err) };
    }
    return { ok: true, message: `${adapter.name} settings saved` };
  }

  if (intent === "testCourier") {
    const cn = String(form.get("testTrackingNumber") ?? "").trim();
    if (!cn) return { ok: false, message: "Enter a tracking number to test with" };
    const { creds } = await getCourierAccount(shop, code);
    try {
      const r = await adapter.getTracking(cn, creds);
      return {
        ok: true,
        message: r.found ? `Connected to ${adapter.name}. Current status: ${r.rawStatus ?? r.status}` : `Connected, but ${adapter.name} has no data for ${cn}`,
        test: {
          found: r.found,
          status: r.status,
          rawStatus: r.rawStatus,
          events: r.events.map((e) => ({ at: e.at?.toISOString() ?? null, rawStatus: e.rawStatus, location: e.location ?? null })),
          raw: JSON.stringify(r.raw, null, 2).slice(0, 5000),
        },
      };
    } catch (err) {
      return { ok: false, message: err instanceof CourierError ? err.message : `Unexpected error: ${String(err)}` };
    }
  }

  return { ok: false, message: "Unknown action" };
};

export default function Settings() {
  const { settings, couriers, rates, encryptionReady } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const nav = useNavigation();
  const busy = nav.state !== "idle";

  return (
    <s-page heading="Settings">
      {!encryptionReady ? (
        <s-banner tone="critical" heading="ENCRYPTION_KEY is missing">
          Courier credentials can&apos;t be saved until ENCRYPTION_KEY is set (see the Stage 2 guide).
        </s-banner>
      ) : null}
      {result ? (
        <s-banner tone={result.ok ? "success" : "critical"} heading={result.ok ? "Done" : "Problem"}>
          {result.message}
        </s-banner>
      ) : null}

      {couriers.map((c) => (
        <s-section key={c.code} heading={`${c.name} account`}>
          <Form method="post">
            <input type="hidden" name="intent" value="saveCourier" />
            <input type="hidden" name="courier" value={c.code} />
            <s-stack direction="block" gap="base">
              <s-checkbox name="enabled" label={`Enable ${c.name} live tracking`} {...(c.enabled ? { checked: true } : {})} />
              {c.enabledByEnv ? (
                <s-banner tone="info" heading={`${c.name} is switched on by your .env / server settings`}>
                  All required {c.name} values are set as environment variables, so live tracking is on even if the box above is unticked.
                </s-banner>
              ) : null}
              {c.fields.map((f) =>
                f.fromEnv ? (
                  <s-text-field
                    key={f.key}
                    label={f.label}
                    value="Set in .env / server environment"
                    disabled
                    details={`From ${f.envName}. Environment values take priority over this page.`}
                  />
                ) : f.type === "select" ? (
                  <s-select key={f.key} name={f.key} label={f.label} value={f.value || f.options?.[0]?.value || ""}>
                    {(f.options ?? []).map((o) => (
                      <s-option key={o.value} value={o.value}>
                        {o.label}
                      </s-option>
                    ))}
                  </s-select>
                ) : f.type === "secret" ? (
                  <s-password-field
                    key={f.key}
                    name={f.key}
                    label={f.label}
                    placeholder={f.saved ? "•••••• saved (leave blank to keep)" : ""}
                    details={`${f.helpText ? `${f.helpText}. ` : ""}Or set ${f.envName} in .env`}
                  />
                ) : (
                  <s-text-field
                    key={f.key}
                    name={f.key}
                    label={f.label}
                    value={f.value}
                    details={`${f.helpText ? `${f.helpText}. ` : ""}Or set ${f.envName} in .env`}
                  />
                ),
              )}
              <s-button type="submit" variant="primary" {...(busy ? { loading: true } : {})}>
                Save {c.name}
              </s-button>
            </s-stack>
          </Form>

          <s-divider />
          <Form method="post">
            <input type="hidden" name="intent" value="testCourier" />
            <input type="hidden" name="courier" value={c.code} />
            <s-stack direction="inline" gap="base" alignItems="end">
              <s-text-field name="testTrackingNumber" label="Test with a real tracking number" placeholder="e.g. 779412326902" />
              <s-button type="submit" {...(busy ? { loading: true } : {})}>
                Test connection
              </s-button>
            </s-stack>
          </Form>
        </s-section>
      ))}

      {result?.test ? (
        <s-section heading="Test result">
          <s-stack direction="block" gap="small-200">
            <s-text>
              Normalized status: <s-badge tone={statusMeta(result.test.status).tone}>{statusMeta(result.test.status).label}</s-badge>
            </s-text>
            {result.test.events.length ? (
              <s-unordered-list>
                {result.test.events.map((e, i) => (
                  <s-list-item key={i}>
                    {e.at ? formatDate(e.at, true) : "(no date)"} — {e.rawStatus}
                    {e.location ? ` (${e.location})` : ""}
                  </s-list-item>
                ))}
              </s-unordered-list>
            ) : null}
            <s-box padding="base" background="subdued" borderRadius="base">
              <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 12 }}>{result.test.raw}</pre>
            </s-box>
          </s-stack>
        </s-section>
      ) : null}

      <s-section heading="Default courier rates (PKR)">
        <s-paragraph>
          Used only when the courier API or a settlement CSV doesn&apos;t give the real figure. Leave blank if you don&apos;t want an estimate.
        </s-paragraph>
        <s-stack direction="block" gap="base">
          {rates.map((r) => (
            <Form method="post" key={r.code}>
              <input type="hidden" name="intent" value="rates" />
              <input type="hidden" name="courier" value={r.code} />
              <s-grid gridTemplateColumns="120px repeat(auto-fit, minmax(140px, 1fr))" gap="base" alignItems="end">
                <s-text type="strong">{r.name}</s-text>
                <s-number-field name="defaultShipping" label="Shipping per parcel" value={r.defaultShipping === null ? "" : String(r.defaultShipping)} min={0} />
                <s-number-field name="defaultReturn" label="Return (RTO) charge" value={r.defaultReturn === null ? "" : String(r.defaultReturn)} min={0} />
                <s-number-field name="codFeePercent" label="COD fee %" value={r.codFeePercent === null ? "" : String(r.codFeePercent)} min={0} step={0.01} />
                <s-number-field name="codFeeFlat" label="COD fee (flat)" value={r.codFeeFlat === null ? "" : String(r.codFeeFlat)} min={0} />
                <s-button type="submit" {...(busy ? { loading: true } : {})}>
                  Save
                </s-button>
              </s-grid>
            </Form>
          ))}
        </s-stack>
      </s-section>

      <s-section heading="Tracking">
        <Form method="post">
          <input type="hidden" name="intent" value="general" />
          <s-stack direction="block" gap="base">
            <s-number-field
              name="stuckDays"
              label="Flag a shipment as stuck after this many days without a courier update"
              value={String(settings.stuckDays)}
              min={1}
              max={60}
            />
            <s-number-field
              name="trackingWindowDays"
              label="Automatically track shipments booked in the last N days"
              details="Raise this once (e.g. 365) to fetch courier history for older orders, then lower it again."
              value={String(settings.trackingWindowDays)}
              min={7}
              max={730}
            />
            <s-number-field
              name="paymentDueDays"
              label="Flag delivered COD parcels as unpaid after this many days"
              value={String(settings.paymentDueDays)}
              min={1}
              max={90}
            />
            <s-button type="submit" variant="primary" {...(busy ? { loading: true } : {})}>
              Save
            </s-button>
          </s-stack>
        </Form>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
