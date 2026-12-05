// TCS adapter. Based on the official "TCS API User Guide v1.0" (envio.tcscourier.com/COD-API-UserManual.pdf).
//
// How TCS auth works (per that guide):
//   1. GET {host}/auth/api/auth  with JSON body { clientid, clientsecret }  -> result.accessToken (Bearer token)
//   2. Every other call sends header  Authorization: Bearer <token>
//   (The e-com booking/payment APIs additionally need username/password -> "accesstoken"; used in Stage 4.)
//
// Tracking:
//   GET {host}/tracking/api/Tracking/GetDynamicTrackDetail  with JSON body { consignee: ["<CN>"] }
//   Response: shipmentinfo[], deliveryinfo[] (with status + code, e.g. "OK" = delivered),
//             checkpoints[] (movement history), shipmentsummary ("Current Status: DELIVERED ...")
//
// ⚠ Things the guide does NOT state and you should confirm with TCS:
//   - rate limits (we stay at 2 requests/second)
//   - the full list of status texts/codes (we match by wording, see mapTcsStatus)
//   - whether your account needs IP whitelisting

import type { DeliveryStatus } from "../../lib/status";
import { requestJson, withRetry } from "./http.server";
import { mapStatusText, parseAmount, parsePkDate } from "./statusText";
import {
  CourierError,
  type CourierAdapter,
  type Credentials,
  type PaymentInfo,
  type TrackingEvent,
  type TrackingResult,
} from "./types";

const HOSTS: Record<string, string> = {
  production: "https://ociconnect.tcscourier.com",
  sandbox: "https://devconnect.tcscourier.com",
};

function host(creds: Credentials): string {
  return HOSTS[creds.environment] ?? HOSTS.production;
}

// ---------- Bearer token (cached in memory until shortly before it expires) ----------
const tokenCache = new Map<string, { token: string; expiresAt: number }>();

async function getBearer(creds: Credentials, force = false): Promise<string> {
  if (!creds.clientId || !creds.clientSecret) {
    throw new CourierError("TCS Client ID and Client Secret are not set (Settings → TCS).");
  }
  const cacheKey = `${host(creds)}|${creds.clientId}`;
  const cached = tokenCache.get(cacheKey);
  if (!force && cached && cached.expiresAt > Date.now() + 60_000) return cached.token;

  const res = await withRetry(() =>
    requestJson({
      method: "GET",
      url: `${host(creds)}/auth/api/auth`,
      body: { clientid: creds.clientId, clientsecret: creds.clientSecret },
    }),
  );
  const token: string | undefined = res.json?.result?.accessToken ?? res.json?.result?.accesstoken;
  if (!token) {
    throw new CourierError(
      `TCS login failed (HTTP ${res.status}${res.json?.code ? `, code ${res.json.code}` : ""}). Check Client ID / Secret and environment.`,
    );
  }
  const expiry = Date.parse(res.json?.result?.expiry ?? "");
  tokenCache.set(cacheKey, {
    token,
    expiresAt: Number.isFinite(expiry) ? expiry : Date.now() + 30 * 60_000,
  });
  return token;
}

// ---------- Status mapping ----------
/** TCS gives wording (and a delivery code like "OK"); the shared keyword mapper handles both. */
export const mapTcsStatus = mapStatusText;

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

/** "Thursday Oct 17, 2024 12:58" (Pakistan time) -> Date */
export function parseTcsDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  const m = s.replace(/\s+/g, " ").match(/([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})(?: (\d{1,2}):(\d{2}))?/);
  if (!m) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const month = MONTHS[m[1].toLowerCase()];
  if (month === undefined) return null;
  const hh = m[4] ? Number(m[4]) : 0;
  const mm = m[5] ? Number(m[5]) : 0;
  return new Date(Date.UTC(Number(m[3]), month, Number(m[2]), hh - 5, mm)); // PKT = UTC+5
}

// ---------- Tracking ----------
async function getTracking(cn: string, creds: Credentials): Promise<TrackingResult> {
  const call = async (token: string) =>
    withRetry(() =>
      requestJson({
        method: "GET",
        url: `${host(creds)}/tracking/api/Tracking/GetDynamicTrackDetail`,
        headers: { Authorization: `Bearer ${token}` },
        body: { consignee: [cn] },
      }),
    );

  let res = await call(await getBearer(creds));
  if (res.status === 401 || res.status === 403) {
    res = await call(await getBearer(creds, true)); // token may have expired early
  }
  if (res.status === 401 || res.status === 403) {
    throw new CourierError(`TCS refused the tracking request (HTTP ${res.status}). Your API account may not have tracking access.`);
  }
  if (res.status >= 400 || !res.json) {
    throw new CourierError(`TCS tracking error (HTTP ${res.status}): ${res.text.slice(0, 200)}`, res.status >= 500);
  }

  return parseTcsTracking(cn, res.json);
}

/** Turn a GetDynamicTrackDetail response into our TrackingResult (separate so it can be tested). */
export function parseTcsTracking(cn: string, j: any): TrackingResult {
  const summary: string = j?.shipmentsummary ?? "";
  if (j.message === "FAIL" || (!j.checkpoints?.length && !j.deliveryinfo?.length)) {
    return { found: false, status: "BOOKED", rawStatus: summary || "No data at TCS yet", deliveredAt: null, events: [], raw: j };
  }

  const events: TrackingEvent[] = [];
  for (const c of j.checkpoints ?? []) {
    if (c?.consignmentno && String(c.consignmentno) !== cn) continue;
    const at = parseTcsDate(c?.datetime);
    if (!at || !c?.status) continue;
    events.push({
      at,
      status: mapTcsStatus(c.status),
      rawStatus: String(c.status).trim(),
      location: c.recievedby ?? null, // (sic) TCS spells it "recievedby"; for checkpoints it's usually the city
    });
  }
  for (const d of j.deliveryinfo ?? []) {
    if (d?.consignmentno && String(d.consignmentno) !== cn) continue;
    const at = parseTcsDate(d?.datetime);
    if (!at || !d?.status) continue;
    const status = mapTcsStatus(d.status, d.code);
    events.push({
      at,
      status,
      rawStatus: `${String(d.status).trim()}${d.code ? ` [${d.code}]` : ""}`,
      location: d.station ?? null,
      reason: status === "DELIVERED" ? (d.recievedby ? `Received by ${d.recievedby}` : null) : String(d.status).trim(),
    });
  }
  events.sort((a, b) => (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0)); // newest first

  // Current status: prefer "Current Status: X" from the summary, else newest known event.
  const current = summary.match(/Current Status:\s*([^\n]+)/i)?.[1]?.trim() ?? null;
  let status: DeliveryStatus = current ? mapTcsStatus(current) : "UNKNOWN";
  if (status === "UNKNOWN") status = events.find((e) => e.status !== "UNKNOWN")?.status ?? "IN_TRANSIT";

  const deliveredEvent = events.find((e) => e.status === "DELIVERED");
  const deliveredOn = summary.match(/Delivered On:\s*([^\n]+)/i)?.[1];
  const deliveredAt = status === "DELIVERED" ? (parseTcsDate(deliveredOn) ?? deliveredEvent?.at ?? null) : null;

  return {
    found: true,
    status,
    rawStatus: current ?? events[0]?.rawStatus ?? null,
    deliveredAt,
    events,
    raw: j,
  };
}

// ---------- E-com access token (username/password), used by the payment APIs ----------
const ecomCache = new Map<string, { token: string; expiresAt: number }>();

async function getEcomToken(creds: Credentials): Promise<string | null> {
  if (!creds.username || !creds.password) return null;
  const cacheKey = `${host(creds)}|${creds.username}`;
  const cached = ecomCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const res = await withRetry(() =>
    requestJson({
      method: "GET",
      url: `${host(creds)}/ecom/api/authentication/token`,
      body: { username: creds.username, password: creds.password },
    }),
  );
  const token: string | undefined = res.json?.accesstoken ?? res.json?.accessToken;
  if (!token) throw new CourierError(`TCS e-com login failed (HTTP ${res.status}). Check the e-com username/password.`);
  const expiry = Date.parse(res.json?.expiry ?? "");
  ecomCache.set(cacheKey, { token, expiresAt: Number.isFinite(expiry) ? expiry : Date.now() + 30 * 60_000 });
  return token;
}

// ---------- Payment status (per CN) ----------
// GET {host}/ecom/api/Payment/status  body { customerno, consignmentno }  (+ accesstoken if you gave e-com login)
// Response detail[]: "cn status", "payment status" (Y/N), "amount paid", "delivery charges", "payment date" (dd/mm/yyyy)
async function getPayment(cn: string, creds: Credentials): Promise<PaymentInfo | null> {
  if (!creds.customerNo) throw new CourierError("TCS account / customer number is not set (Settings → TCS).");
  const accesstoken = await getEcomToken(creds);
  const call = async (bearer: string) =>
    withRetry(() =>
      requestJson({
        method: "GET",
        url: `${host(creds)}/ecom/api/Payment/status`,
        headers: { Authorization: `Bearer ${bearer}` },
        body: { customerno: creds.customerNo, consignmentno: cn, ...(accesstoken ? { accesstoken } : {}) },
      }),
    );
  let res = await call(await getBearer(creds));
  if (res.status === 401 || res.status === 403) res = await call(await getBearer(creds, true));
  if (res.status === 401 || res.status === 403) {
    throw new CourierError(`TCS refused the payment request (HTTP ${res.status}). Ask TCS for Payment API access.`);
  }
  if (res.status >= 400 || !res.json) {
    throw new CourierError(`TCS payment error (HTTP ${res.status}): ${res.text.slice(0, 200)}`, res.status >= 500);
  }
  return parseTcsPayment(cn, res.json);
}

export function parseTcsPayment(cn: string, j: any): PaymentInfo | null {
  const rows: any[] = Array.isArray(j?.detail) ? j.detail : [];
  const d = rows.find((r) => String(r?.["cn by courier"] ?? "") === cn) ?? rows[0];
  if (!d) return null; // "Invalid CN" or not invoiced yet
  const paidAmount = parseAmount(d["amount paid"]);
  const flag = String(d["payment status"] ?? "").toUpperCase();
  return {
    codAmount: null, // not in this API; we use the Shopify order total
    paid: flag === "Y" || (paidAmount ?? 0) > 0,
    paidAmount: paidAmount && paidAmount > 0 ? paidAmount : null,
    paidAt: parsePkDate(d["payment date"]),
    paymentRef: null,
    shippingCharge: parseAmount(d["delivery charges"]),
    returnCharge: null, // not in this API; use the default return charge or a settlement CSV
    codFee: null,
    courierStatus: d["cn status"] ?? null,
    raw: j,
  };
}

export const tcsAdapter: CourierAdapter = {
  code: "tcs",
  name: "TCS",
  maxRequestsPerSecond: 2,
  credentialFields: [
    {
      key: "environment",
      label: "Environment",
      type: "select",
      required: true,
      options: [
        { value: "production", label: "Production (live)" },
        { value: "sandbox", label: "Sandbox (testing)" },
      ],
    },
    { key: "clientId", label: "Client ID", type: "text", required: true, helpText: "Provided by TCS" },
    { key: "clientSecret", label: "Client Secret", type: "secret", required: true, helpText: "Provided by TCS" },
    { key: "username", label: "E-com API username", type: "text", helpText: "Needed later for COD payment status (Stage 4)" },
    { key: "password", label: "E-com API password", type: "secret", helpText: "Needed later for COD payment status (Stage 4)" },
    { key: "customerNo", label: "TCS account / customer number", type: "text", helpText: "Your TCS account number" },
  ],
  getTracking,
  getPayment,
};
