// The cost components you can switch on/off in the profit formula (shared by browser + server).

export const COMPONENTS = [
  { key: "cogs", label: "Product cost (COGS)" },
  { key: "shipping", label: "Shipping charges" },
  { key: "returns", label: "Return (RTO) charges" },
  { key: "codFees", label: "COD fees" },
  { key: "refunds", label: "Refunds" },
] as const;
export type ComponentKey = (typeof COMPONENTS)[number]["key"];
export type Toggles = Record<ComponentKey, boolean>;
