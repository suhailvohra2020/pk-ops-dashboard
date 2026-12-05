// POST /app/sync  -> used by the "Sync now" and "Re-import everything" buttons.

import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { resetImport, runSync } from "../services/shopify/sync.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const form = await request.formData();
  if (form.get("intent") === "reimport") {
    await resetImport(session.shop);
  }
  return runSync(admin, session.shop);
};
