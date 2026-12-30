export type ExternalHeartbeatSample = {
  source: "external-vps";
  observedAtMs: number;
  lastLocalReportAtMs: number | null;
};

export type ExternalHostView = {
  hostReachable: boolean;
  reason: "local_report_current" | "local_report_silent" | "local_report_missing";
};

/** Later VPS phase. The laptop watchdog cannot call this after the laptop is powered off. */
export function externalHostView(sample: ExternalHeartbeatSample, nowMs: number, silenceMs: number): ExternalHostView {
  if (sample.source !== "external-vps") return { hostReachable: false, reason: "local_report_missing" };
  if (sample.lastLocalReportAtMs === null || !Number.isFinite(sample.lastLocalReportAtMs)) {
    return { hostReachable: false, reason: "local_report_missing" };
  }
  if (nowMs - sample.lastLocalReportAtMs > silenceMs) return { hostReachable: false, reason: "local_report_silent" };
  return { hostReachable: true, reason: "local_report_current" };
}
