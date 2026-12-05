// One place for the courier money rules, used by the Couriers page and the Finance page so they always agree.
//
//   COD amount      = courier's figure if known, else the Shopify order's current total (COD orders only)
//   Shipping charge = courier/CSV figure, else your default (not for cancelled shipments)
//   Return charge   = courier/CSV figure, else your default (RTO parcels only)
//   COD fee         = courier/CSV figure, else default % + flat (delivered COD parcels only)

export const RTO_STATUSES = new Set(["RETURN_IN_TRANSIT", "RETURNED_TO_SHIPPER"]);

export type RateDefaults = {
  defaultShipping: number | null;
  defaultReturn: number | null;
  codFeePercent: number | null;
  codFeeFlat: number | null;
} | null | undefined;

export type ShipmentMoneyInput = {
  status: string;
  codAmount: number | null;
  shippingCharge: number | null;
  returnCharge: number | null;
  codFee: number | null;
};

export type OrderMoneyInput = {
  paymentType: string;
  total: number;
  currentTotal: number;
  cancelledAt: Date | null;
};

export function shipmentMoney(s: ShipmentMoneyInput, o: OrderMoneyInput, def: RateDefaults) {
  const isCod = o.paymentType === "COD";
  const expectedCod = isCod ? o.currentTotal || (o.cancelledAt ? 0 : o.total) : 0;
  const codAmount = s.codAmount ?? expectedCod;
  const delivered = s.status === "DELIVERED";
  const returned = RTO_STATUSES.has(s.status);
  const cancelled = s.status === "CANCELLED";

  let estimated = false;
  let shipping = 0;
  if (!cancelled) {
    if (s.shippingCharge !== null) shipping = s.shippingCharge;
    else if (def?.defaultShipping) {
      shipping = def.defaultShipping;
      estimated = true;
    }
  }
  let returnCharge = s.returnCharge ?? 0;
  if (returned && s.returnCharge === null && def?.defaultReturn) {
    returnCharge = def.defaultReturn;
    estimated = true;
  }
  let codFee = s.codFee ?? 0;
  if (delivered && isCod && s.codFee === null && (def?.codFeePercent || def?.codFeeFlat)) {
    codFee = (codAmount * (def.codFeePercent ?? 0)) / 100 + (def.codFeeFlat ?? 0);
    estimated = true;
  }
  return {
    isCod,
    expectedCod,
    codAmount,
    delivered,
    returned,
    cancelled,
    collected: delivered && isCod ? codAmount : 0,
    shipping,
    returnCharge,
    codFee,
    estimated,
  };
}
