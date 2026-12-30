/** Classifies one collector connection probe. It does not open a broker session. */

export const DEFAULT_SESSION_FAILURE_THRESHOLD = 3;

export type SessionProbe = { connection: string; code?: string | null } | null;

export type SessionAssessment = {
  state: string;
  consecutive: number;
  exit: boolean;
  reason: string;
};

export function sessionFailureThreshold(raw: string | undefined): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) return DEFAULT_SESSION_FAILURE_THRESHOLD;
  return Math.min(3, Math.max(2, parsed));
}

export function assessSessionProbe(status: SessionProbe, previousConsecutive: number, threshold: number): SessionAssessment {
  const connection = status?.connection ?? null;
  const code = status?.code ?? null;
  if (connection === "connected") {
    return { state: "CONNECTED", consecutive: 0, exit: false, reason: "connected" };
  }
  if (connection === "connecting") {
    return { state: "RECONNECTING", consecutive: previousConsecutive, exit: false, reason: "reconnecting" };
  }
  if (code === "retries_exhausted") {
    return { state: "RECONNECTION_FAILED", consecutive: previousConsecutive + 1, exit: true, reason: "reconnection_failed" };
  }
  const consecutive = previousConsecutive + 1;
  if (consecutive < threshold) {
    return { state: "CONNECTION_SUSPECTED", consecutive, exit: false, reason: "connection_suspected" };
  }
  if (connection === "disconnected") {
    return { state: "BROKER_DISCONNECTED", consecutive, exit: true, reason: "session_not_connected" };
  }
  if (connection === "crashed" || connection === "stopped" || connection === null) {
    return { state: "ADAPTER_UNAVAILABLE", consecutive, exit: true, reason: "adapter_unavailable" };
  }
  return { state: "TRANSPORT_UNAVAILABLE", consecutive, exit: true, reason: "session_not_connected" };
}
