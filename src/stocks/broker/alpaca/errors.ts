import type { AlpacaBrokerErrorCode } from "./types.js";

export function normalizeAlpacaBrokerError(input: {
  status?: number;
  timedOut?: boolean;
  invalidJson?: boolean;
  invalidPayload?: boolean;
  transportMessage?: string;
}): { reason: AlpacaBrokerErrorCode; detail: string } {
  if (input.timedOut === true) {
    return { reason: "timeout", detail: "The Alpaca paper request timed out." };
  }
  if (input.status === 429) {
    return { reason: "rate_limited", detail: "Alpaca returned HTTP 429. The request was not retried." };
  }
  if (input.status === 401 || input.status === 403) {
    return { reason: "auth_rejected", detail: `Alpaca returned HTTP ${input.status}.` };
  }
  if (input.invalidJson === true) {
    return { reason: "invalid_json", detail: "Alpaca paper response was not JSON." };
  }
  if (input.invalidPayload === true) {
    return { reason: "invalid_payload", detail: "Alpaca paper payload could not be parsed. No value was invented." };
  }
  if (input.status !== undefined && (input.status < 200 || input.status >= 300)) {
    return { reason: "provider_error", detail: `Alpaca returned HTTP ${input.status}.` };
  }
  return { reason: "transport_failed", detail: input.transportMessage ?? "Alpaca paper transport failed." };
}
