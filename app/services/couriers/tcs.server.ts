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
import { CourierError, type CourierAdapter, type Credentials, type TrackingEvent, type TrackingResult } from "./types";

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
/** Map TCS wording (and delivery code) to our normalized status. Order of checks matters. */
export function mapTcsStatus(text: string | null | undefined, code?: string | null): DeliveryStatus {
  const t = (text ?? "").toLowerCase();
  if (code === "OK") return "DELIVERED";
  if (/return(ed)?\s+(to\s+)?(shipper|origin|sender)|rts\b|return delivered/.test(t)) return "RETURNED_TO_SHIPPER";
  if (/\bdelivered\b/.test(t) && !/not delivered|undelivered/.test(t)) return "DELIVERED";
  if (/return/.test(t)) return "RETURN_IN_TRANSIT";
  if (/out for delivery|on route|with courier for delivery/.test(t)) return "OUT_FOR_DELIVERY";
  if (/refus|not available|unavailable|unable|incomplete address|wrong address|closed|attempt|failed|not deliver|undeliver|cancel/.test(t))
    return "DELIVERY_FAILED";
  if (/arriv|depart|transit|dispatch|forward|hub|facility|received at|awaiting receiver|collection/.test(t))
    return "IN_TRANSIT";
  if (/picked|pick up|pickup/.test(t)) return "PICKED_UP";
  if (/book|information received|shipment created/.test(t)) return "BOOKED";
  return "UNKNOWN";
}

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
  events.sort((a, b) => b.at.getTime() - a.at.getTime()); // newest first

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
};
