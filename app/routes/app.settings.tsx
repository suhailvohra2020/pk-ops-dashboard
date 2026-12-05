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
  return {
    settings: { stuckDays: settings.stuckDays, trackingWindowDays: settings.trackingWindowDays },
    couriers,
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
    events: { at: string; rawStatus: string; location: string | null }[];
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
    await db.appSettings.upsert({
      where: { shop },
      create: { shop, stuckDays, trackingWindowDays },
      update: { stuckDays, trackingWindowDays },
    });
    return { ok: true, message: "Settings saved" };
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
          events: r.events.map((e) => ({ at: e.at.toISOString(), rawStatus: e.rawStatus, location: e.location ?? null })),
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
  const { settings, couriers, encryptionReady } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const nav = useNavigation();
  const busy = nav.state !== "idle";

  return (
    <s-page heading="Settings">
      {!encryptionReady ? (
        <s-banner tone="critical" heading="ENCRYPTION_KEY is missing">
          Courier credentials can't be saved until ENCRYPTION_KEY is set (see the Stage 2 guide).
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
              {c.fields.map((f) =>
                f.type === "select" ? (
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
                    details={f.helpText}
                  />
                ) : (
                  <s-text-field key={f.key} name={f.key} label={f.label} value={f.value} details={f.helpText} />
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
                    {formatDate(e.at, true)} — {e.rawStatus}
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
