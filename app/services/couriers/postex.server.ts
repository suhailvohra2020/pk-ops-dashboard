// PostEx adapter. Based on the official "PostEx Merchant API Integration Guide" (v4.1.9,
// merchant-api-guide.s3.ap-south-1.amazonaws.com/PostEx-COD_API_Integration_Guide_V4.1.9.pdf).
//
// Auth: header `token: <your merchant API token>` (from the PostEx merchant portal).
// Tracking:       GET {base}/v1/track-order/{trackingNumber}
//   dist: invoicePayment (COD amount), transactionFee/transactionTax (delivery charges),
//         reversalFee/reversalTax (return charges), upfrontPayment/reservePayment (paid to you),
//         orderPickupDate, orderDeliveryDate, transactionStatus,
//         transactionStatusHistory[] { transactionStatusMessage, transactionStatusMessageCode }  (NO dates)
// Payment status: GET {base}/v1/payment-status/{trackingNumber}
//   dist: settle (bool), settlementDate, upfrontPaymentDate, cprNumber_1, reservePaymentDate, cprNumber_2
//
// ⚠ Not stated in the guide (verify with PostEx): rate limits, date formats, order of the history list.

import type { DeliveryStatus } from "../../lib/status";
import { requestJson, withRetry, type HttpResponse } from "./http.server";
import { mapStatusText, parseAmount, parsePkDate } from "./statusText";
import {
  CourierError,
  type CourierAdapter,
  type Credentials,
  type PaymentInfo,
  type TrackingEvent,
  type TrackingResult,
} from "./types";

const BASE = "https://api.postex.pk/services/integration/api/order";

/** Status codes from the PostEx guide (section 3.8.3). */
const POSTEX_CODES: Record<string, DeliveryStatus> = {
  "0001": "BOOKED", // At Merchant's Warehouse
  "0002": "RETURNED_TO_SHIPPER", // Returned
  "0003": "PICKED_UP", // At PostEx Warehouse
  "0004": "IN_TRANSIT", // Package on Route
  "0005": "DELIVERED", // Delivered
  "0006": "RETURNED_TO_SHIPPER", // Returned
  "0007": "RETURNED_TO_SHIPPER", // Returned
  "0008": "DELIVERY_FAILED", // Delivery Under Review
  "0013": "DELIVERY_FAILED", // Attempt Made: <reason>
};

export function mapPostexStatus(code: string | null | undefined, message: string | null | undefined): DeliveryStatus {
  return (code && POSTEX_CODES[code.trim()]) || mapStatusText(message);
}

async function call(path: string, creds: Credentials): Promise<HttpResponse> {
  if (!creds.token) throw new CourierError("PostEx API token is not set (Settings → PostEx).");
  const res = await withRetry(() => requestJson({ method: "GET", url: `${BASE}${path}`, headers: { token: creds.token } }));
  const code = String(res.json?.statusCode ?? res.status);
  if (res.status === 401 || res.status === 403 || code === "401" || code === "403") {
    throw new CourierError("PostEx rejected the API token. Copy it again from the PostEx merchant portal.");
  }
  return res;
}

function notFound(res: HttpResponse): boolean {
  return res.status === 404 || String(res.json?.statusCode) === "404" || !res.json?.dist;
}

export function parsePostexTracking(j: any): TrackingResult {
  const d = j?.dist;
  if (!d) return { found: false, status: "BOOKED", rawStatus: j?.statusMessage ?? "Not found at PostEx", deliveredAt: null, events: [], raw: j };

  // History has no dates. We give dates to the few steps PostEx does date; the rest get the time we first see them.
  const history: any[] = Array.isArray(d.transactionStatusHistory) ? d.transactionStatusHistory : [];
  const knownDates: Record<string, Date | null> = {
    "0001": parsePkDate(d.transactionDate),
    "0003": parsePkDate(d.orderPickupDate),
    "0005": parsePkDate(d.orderDeliveryDate),
  };
  const events: TrackingEvent[] = history
    .filter((h) => h?.transactionStatusMessage)
    .map((h) => {
      const code = String(h.transactionStatusMessageCode ?? "").trim();
      const message = String(h.transactionStatusMessage).trim();
      const status = mapPostexStatus(code, message);
      return {
        at: knownDates[code] ?? null,
        status,
        rawStatus: code ? `${message} [${code}]` : message,
        reason: status === "DELIVERY_FAILED" ? message.replace(/^attempt made:\s*/i, "") : null,
      };
    })
    .reverse(); // assume PostEx lists oldest first -> newest first

  const latest = history[history.length - 1];
  let status: DeliveryStatus = latest
    ? mapPostexStatus(latest.transactionStatusMessageCode, latest.transactionStatusMessage)
    : mapStatusText(d.transactionStatus);
  if (status === "UNKNOWN") status = mapStatusText(d.transactionStatus);

  return {
    found: true,
    status,
    rawStatus: d.transactionStatus || latest?.transactionStatusMessage || null,
    deliveredAt: status === "DELIVERED" ? (parsePkDate(d.orderDeliveryDate) ?? null) : null,
    events,
    raw: j,
  };
}

async function getTracking(trackingNumber: string, creds: Credentials): Promise<TrackingResult> {
  const res = await call(`/v1/track-order/${encodeURIComponent(trackingNumber)}`, creds);
  if (notFound(res)) return parsePostexTracking(null);
  if (res.status >= 400) throw new CourierError(`PostEx tracking error (HTTP ${res.status})`, res.status >= 500);
  return parsePostexTracking(res.json);
}

export function parsePostexPayment(track: any, pay: any): PaymentInfo | null {
  const d = track?.dist;
  const p = pay?.dist;
  if (!d && !p) return null;
  const sum = (...vals: unknown[]) => {
    const nums = vals.map(parseAmount).filter((n): n is number => n !== null);
    const total = nums.reduce((a, b) => a + b, 0);
    return nums.length && total > 0 ? Math.round(total * 100) / 100 : null;
  };
  const paidAmount = sum(d?.upfrontPayment, d?.reservePayment);
  return {
    codAmount: parseAmount(d?.invoicePayment),
    paid: p?.settle === true || p?.settle === "true",
    paidAmount,
    paidAt: parsePkDate(p?.settlementDate) ?? parsePkDate(p?.reservePaymentDate) ?? parsePkDate(p?.upfrontPaymentDate),
    paymentRef: [p?.cprNumber_1, p?.cprNumber_2].filter(Boolean).join(", ") || null,
    shippingCharge: sum(d?.transactionFee, d?.transactionTax),
    returnCharge: sum(d?.reversalFee, d?.reversalTax),
    codFee: null, // included in transactionFee for PostEx
    courierStatus: d?.transactionStatus ?? null,
    raw: { track, pay },
  };
}

async function getPayment(trackingNumber: string, creds: Credentials): Promise<PaymentInfo | null> {
  const tn = encodeURIComponent(trackingNumber);
  const track = await call(`/v1/track-order/${tn}`, creds);
  const pay = await call(`/v1/payment-status/${tn}`, creds);
  return parsePostexPayment(notFound(track) ? null : track.json, notFound(pay) ? null : pay.json);
}

export const postexAdapter: CourierAdapter = {
  code: "postex",
  name: "PostEx",
  maxRequestsPerSecond: 2,
  credentialFields: [
    { key: "token", label: "API token", type: "secret", required: true, helpText: "PostEx merchant portal → Integration / API token" },
  ],
  getTracking,
  getPayment,
};
