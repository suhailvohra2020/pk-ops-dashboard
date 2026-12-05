// Shared (browser + server) status definitions.
// Every courier adapter maps its own wording onto these normalized statuses.

export const DELIVERY_STATUSES = [
  "UNFULFILLED",
  "BOOKED",
  "PICKED_UP",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "DELIVERY_FAILED",
  "RETURN_IN_TRANSIT",
  "RETURNED_TO_SHIPPER",
  "CANCELLED",
  "UNKNOWN",
] as const;

export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

type Tone = "success" | "info" | "warning" | "critical" | "neutral";

export const STATUS_META: Record<string, { label: string; tone: Tone }> = {
  UNFULFILLED: { label: "Unfulfilled", tone: "neutral" },
  BOOKED: { label: "Booked", tone: "info" },
  PICKED_UP: { label: "Picked up", tone: "info" },
  IN_TRANSIT: { label: "In transit", tone: "info" },
  OUT_FOR_DELIVERY: { label: "Out for delivery", tone: "warning" },
  DELIVERED: { label: "Delivered", tone: "success" },
  DELIVERY_FAILED: { label: "Delivery failed", tone: "critical" },
  RETURN_IN_TRANSIT: { label: "Return in transit", tone: "warning" },
  RETURNED_TO_SHIPPER: { label: "Returned (RTO)", tone: "critical" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
  UNKNOWN: { label: "Unknown", tone: "neutral" },
};

export function statusMeta(status: string | null | undefined) {
  return STATUS_META[status ?? "UNKNOWN"] ?? { label: status ?? "Unknown", tone: "neutral" as Tone };
}

/** Statuses after which we stop polling the courier. */
export const FINAL_STATUSES = new Set(["DELIVERED", "RETURNED_TO_SHIPPER", "CANCELLED"]);

/**
 * Shopify's own fulfillment displayStatus -> our status.
 * Used only until a courier adapter (Stage 2) gives us real tracking.
 */
export function fromShopifyFulfillmentStatus(displayStatus: string | null | undefined): DeliveryStatus {
  switch (displayStatus) {
    case "DELIVERED":
      return "DELIVERED";
    case "IN_TRANSIT":
      return "IN_TRANSIT";
    case "OUT_FOR_DELIVERY":
      return "OUT_FOR_DELIVERY";
    case "PICKED_UP":
      return "PICKED_UP";
    case "ATTEMPTED_DELIVERY":
    case "NOT_DELIVERED":
    case "FAILURE":
      return "DELIVERY_FAILED";
    case "CANCELED":
    case "LABEL_VOIDED":
      return "CANCELLED";
    default:
      return "BOOKED";
  }
}
