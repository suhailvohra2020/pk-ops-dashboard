// "Export CSV" button: downloads ALL rows matching the page's current filters (not just the visible page).

import { useState } from "react";
import { useLocation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { downloadFile } from "../lib/download";

export function ExportCsvButton({ table }: { table: "orders" | "shipments" | "refunds" | "returns" }) {
  const location = useLocation();
  const shopify = useAppBridge();
  const [busy, setBusy] = useState(false);
  const onClick = async () => {
    const sp = new URLSearchParams(location.search);
    sp.delete("page");
    sp.set("table", table);
    setBusy(true);
    try {
      await downloadFile(`/app/table-export?${sp.toString()}`, `${table}.csv`);
    } catch (e) {
      shopify.toast.show(String(e), { isError: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <s-button slot="secondary-actions" onClick={onClick} {...(busy ? { loading: true } : {})}>
      Export CSV
    </s-button>
  );
}
