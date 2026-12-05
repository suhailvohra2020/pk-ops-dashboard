// HTTP helper for courier APIs.
// Why not fetch()? TCS's API expects a JSON body on GET requests, which fetch() refuses to send.
// node:https allows it.

import https from "node:https";
import { CourierError } from "./types";

export type HttpResponse = { status: number; json: any; text: string };

export function requestJson(opts: {
  method: "GET" | "POST";
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
}): Promise<HttpResponse> {
  const url = new URL(opts.url);
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);

  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        method: opts.method,
        hostname: url.hostname,
        port: url.port || 443,
        path: url.pathname + url.search,
        timeout: opts.timeoutMs ?? 20_000,
        headers: {
          Accept: "application/json",
          ...(payload
            ? { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(payload)) }
            : {}),
          ...opts.headers,
        },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => {
          let json: any = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            /* not JSON */
          }
          resolve({ status: res.statusCode ?? 0, json, text });
        });
      },
    );
    req.on("timeout", () => req.destroy(new CourierError("Courier API timed out", true)));
    req.on("error", (err) =>
      reject(err instanceof CourierError ? err : new CourierError(`Network error: ${err.message}`, true)),
    );
    if (payload) req.write(payload);
    req.end();
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retry network errors, timeouts, 429 and 5xx with exponential backoff (1s, 2s, 4s). */
export async function withRetry(fn: () => Promise<HttpResponse>, attempts = 3): Promise<HttpResponse> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fn();
      if ((res.status === 429 || res.status >= 500) && i < attempts - 1) {
        await sleep(1000 * 2 ** i);
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (err instanceof CourierError && !err.retryable) throw err;
      if (i < attempts - 1) await sleep(1000 * 2 ** i);
    }
  }
  throw lastErr instanceof Error ? lastErr : new CourierError("Courier API request failed");
}
