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
  at: Date;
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

export interface CourierAdapter {
  code: string;
  name: string;
  credentialFields: CredentialField[];
  /** stay under the courier's rate limit */
  maxRequestsPerSecond: number;
  getTracking(trackingNumber: string, creds: Credentials): Promise<TrackingResult>;
  // Stage 4 adds: getCODInfo, getCharges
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
