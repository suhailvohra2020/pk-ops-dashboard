// Read/save courier credentials (encrypted) and app settings.

import db from "../../db.server";
import { decryptJson, encryptJson } from "../crypto.server";
import { getAdapter } from "./registry.server";
import type { Credentials } from "./types";

export async function getCourierAccount(shop: string, code: string): Promise<{ enabled: boolean; creds: Credentials }> {
  const row = await db.courierAccount.findUnique({ where: { shop_code: { shop, code } } });
  if (!row) return { enabled: false, creds: {} };
  let creds: Credentials = {};
  if (row.credentialsEncrypted) {
    try {
      creds = decryptJson<Credentials>(row.credentialsEncrypted);
    } catch (err) {
      console.error(`[couriers] cannot decrypt ${code} credentials (was ENCRYPTION_KEY changed?)`, err);
    }
  }
  return { enabled: row.enabled, creds };
}

/** Values for the settings form: secrets are replaced by a "saved" flag and never sent to the browser. */
export async function getCourierAccountForForm(shop: string, code: string) {
  const adapter = getAdapter(code);
  const { enabled, creds } = await getCourierAccount(shop, code);
  const fields = (adapter?.credentialFields ?? []).map((f) => ({
    ...f,
    value: f.type === "secret" ? "" : (creds[f.key] ?? ""),
    saved: !!creds[f.key],
  }));
  return { enabled, fields };
}

/** Merge new values in. Blank secret fields keep the saved value. */
export async function saveCourierAccount(shop: string, code: string, enabled: boolean, input: Credentials) {
  const adapter = getAdapter(code);
  if (!adapter) throw new Error(`Unknown courier ${code}`);
  const { creds: existing } = await getCourierAccount(shop, code);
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
