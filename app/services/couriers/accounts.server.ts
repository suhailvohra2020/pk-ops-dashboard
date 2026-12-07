// Courier credentials and app settings.
//
// Credentials can come from two places; environment variables WIN:
//   1. .env file (development) / environment variables on the server (production), e.g.
//        TCS_CLIENT_ID, TCS_CLIENT_SECRET, TCS_USERNAME, TCS_PASSWORD, TCS_CUSTOMER_NO, TCS_ENVIRONMENT, POSTEX_TOKEN
//      Name = <COURIER>_<FIELD>, field names from each adapter's credentialFields (camelCase -> UPPER_SNAKE).
//   2. The Settings page (stored AES-256-GCM encrypted in the database).
// Secrets are never sent to the browser or written to logs.

import "../../env.server";
import db from "../../db.server";
import { decryptJson, encryptJson } from "../crypto.server";
import { getAdapter } from "./registry.server";
import type { Credentials } from "./types";

/** "tcs" + "clientId" -> "TCS_CLIENT_ID" */
export function envName(code: string, key: string): string {
  return `${code}_${key.replace(/([a-z0-9])([A-Z])/g, "$1_$2")}`.toUpperCase();
}

/** Credentials set as environment variables for this courier. */
function envCreds(code: string): Credentials {
  const adapter = getAdapter(code);
  const out: Credentials = {};
  for (const f of adapter?.credentialFields ?? []) {
    const v = process.env[envName(code, f.key)]?.trim();
    if (v) out[f.key] = v;
  }
  return out;
}

/**
 * Courier is switched on by .env when every required credential (text/secret, not dropdowns which have defaults)
 * is set as an environment variable. <COURIER>_ENABLED=false always switches it off.
 */
function envEnabled(code: string, fromEnv: Credentials): boolean {
  const adapter = getAdapter(code);
  if (!adapter || process.env[`${code.toUpperCase()}_ENABLED`] === "false") return false;
  const required = adapter.credentialFields.filter((f) => f.required && f.type !== "select");
  return required.length > 0 && required.every((f) => !!fromEnv[f.key]);
}

async function dbAccount(shop: string, code: string): Promise<{ enabled: boolean; creds: Credentials }> {
  const row = await db.courierAccount.findUnique({ where: { shop_code: { shop, code } } });
  if (!row) return { enabled: false, creds: {} };
  let creds: Credentials = {};
  if (row.credentialsEncrypted) {
    try {
      creds = decryptJson<Credentials>(row.credentialsEncrypted);
    } catch {
      console.error(`[couriers] cannot decrypt ${code} credentials (was ENCRYPTION_KEY changed?)`);
    }
  }
  return { enabled: row.enabled, creds };
}

/** Credentials used to call the courier: Settings values, overridden by environment variables. */
export async function getCourierAccount(shop: string, code: string): Promise<{ enabled: boolean; creds: Credentials }> {
  const saved = await dbAccount(shop, code);
  const fromEnv = envCreds(code);
  const creds = { ...saved.creds, ...fromEnv };
  if (process.env[`${code.toUpperCase()}_ENABLED`] === "false") return { enabled: false, creds };
  return { enabled: saved.enabled || envEnabled(code, fromEnv), creds };
}

/** Values for the Settings form. Secrets are never sent to the browser; env-provided fields are marked. */
export async function getCourierAccountForForm(shop: string, code: string) {
  const adapter = getAdapter(code);
  const saved = await dbAccount(shop, code);
  const fromEnv = envCreds(code);
  const creds = { ...saved.creds, ...fromEnv };
  const fields = (adapter?.credentialFields ?? []).map((f) => ({
    ...f,
    envName: envName(code, f.key),
    fromEnv: !!fromEnv[f.key],
    value: f.type === "secret" || fromEnv[f.key] ? "" : (creds[f.key] ?? ""),
    saved: !!creds[f.key],
  }));
  return { enabled: saved.enabled || envEnabled(code, fromEnv), enabledByEnv: !saved.enabled && envEnabled(code, fromEnv), fields };
}

/** Save Settings values (only what's typed on the page; .env values are never copied into the database). */
export async function saveCourierAccount(shop: string, code: string, enabled: boolean, input: Credentials) {
  const adapter = getAdapter(code);
  if (!adapter) throw new Error(`Unknown courier ${code}`);
  const { creds: existing } = await dbAccount(shop, code);
  const merged: Credentials = { ...existing };
  for (const f of adapter.credentialFields) {
    const v = (input[f.key] ?? "").trim();
    if (f.type === "secret" && v === "") continue; // keep existing secret
    merged[f.key] = v;
  }
  const credentialsEncrypted = encryptJson(merged);
  await db.courierAccount.upsert({
    where: { shop_code: { shop, code } },
    create: { shop, code, enabled, credentialsEncrypted },
    update: { enabled, credentialsEncrypted },
  });
}

export async function getSettings(shop: string) {
  return db.appSettings.upsert({ where: { shop }, create: { shop }, update: {} });
}
