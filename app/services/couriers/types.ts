// The common interface every courier adapter implements.
// To add a courier: create <name>.server.ts implementing CourierAdapter, then add it to registry.server.ts.

import type { DeliveryStatus } from "../../lib/status";

export type CredentialField = {
  key: string;
  label: string;
  /** secret = never sent back to the browser after saving */
  type: "text" | "secret" | "select";
  required?: boolean;
  options?: { value: string; label: string }[];
  helpText?: string;
};

export type Credentials = Record<string, string>;

export type TrackingEvent = {
  /** null = the courier doesn't say when (e.g. PostEx history); we record when we first saw it */
  at: Date | null;
  status: DeliveryStatus;
  rawStatus: string;
  location?: string | null;
  reason?: string | null;
};

export type TrackingResult = {
  /** false = courier has no record of this number (yet) */
  found: boolean;
  status: DeliveryStatus;
  rawStatus: string | null;
  deliveredAt: Date | null;
  events: TrackingEvent[];
  /** courier's original response, used by "Test connection" for debugging */
  raw?: unknown;
};

/** What the courier says about money for one parcel. null = courier didn't say. */
export type PaymentInfo = {
  codAmount: number | null; // amount collected / to collect from the customer
  paid: boolean; // courier has paid you for this parcel
  paidAmount: number | null; // amount transferred to you
  paidAt: Date | null;
  paymentRef: string | null; // CPR / invoice number
  shippingCharge: number | null;
  returnCharge: number | null;
  codFee: number | null;
  courierStatus: string | null; // parcel status according to the courier's payment system
  raw?: unknown;
};

export interface CourierAdapter {
  code: string;
  name: string;
  credentialFields: CredentialField[];
  /** stay under the courier's rate limit */
  maxRequestsPerSecond: number;
  getTracking(trackingNumber: string, creds: Credentials): Promise<TrackingResult>;
  /** COD amount, charges and payment status for one parcel (optional: not every courier offers it). */
  getPayment?(trackingNumber: string, creds: Credentials): Promise<PaymentInfo | null>;
}

/** Error with a message that is safe to show in the UI (never contains secrets). */
export class CourierError extends Error {
  constructor(
    message: string,
    public retryable = false,
  ) {
    super(message);
    this.name = "CourierError";
  }
}
