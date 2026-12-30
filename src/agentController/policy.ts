/** Mobile actions. A phone cannot send a shell command or a free-form prompt. */
export const AGENT_ACTIONS = ["status", "report", "pause", "continue", "prepare_continue", "register_push", "revoke"] as const;

export type AgentAction = (typeof AGENT_ACTIONS)[number];

export function parseAgentAction(value: unknown): AgentAction | null {
  return typeof value === "string" && (AGENT_ACTIONS as readonly string[]).includes(value) ? value as AgentAction : null;
}

export function bindAddressAllowed(host: string, tailscale: string | null = null): boolean {
  if (host === "127.0.0.1" || host === "::1") return true;
  return tailscale !== null && host === tailscale && tailscaleAddress([host]) === host;
}

/** Tailscale's CGNAT range. A public address and 0.0.0.0 are never accepted. */
export function tailscaleAddress(addresses: readonly string[]): string | null {
  for (const address of addresses) {
    const parts = address.split(".");
    if (parts.length !== 4) continue;
    const numbers = parts.map((part) => Number(part));
    if (numbers.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) continue;
    if (numbers[0] === 100 && numbers[1] !== undefined && numbers[1] >= 64 && numbers[1] <= 127) return address;
  }
  return null;
}

export function privateLinkReadiness(input: { selfOnline: boolean; peerOnline: boolean }): "PHONE_TAILSCALE_LIVE_TEST_PENDING" | "peer_online" {
  if (!input.selfOnline || !input.peerOnline) return "PHONE_TAILSCALE_LIVE_TEST_PENDING";
  return "peer_online";
}

export function connectionDiagnostic(input: {
  privateUrlConfigured: boolean;
  pcOnline: boolean | null;
  phoneOnline: boolean | null;
  controllerReachable: boolean | null;
  paired: boolean;
  revoked: boolean;
  authenticated: boolean;
  liveTestCompleted: boolean;
}): "PRIVATE_URL_NOT_CONFIGURED" | "PC_TAILSCALE_OFFLINE" | "PHONE_TAILSCALE_OFFLINE" | "CONTROLLER_NOT_RUNNING" | "DEVICE_REVOKED" | "PAIRING_REQUIRED" | "AUTHENTICATION_REQUIRED" | "PHONE_TAILSCALE_LIVE_TEST_PENDING" | "CONNECTED" {
  if (!input.privateUrlConfigured) return "PRIVATE_URL_NOT_CONFIGURED";
  if (input.pcOnline === false) return "PC_TAILSCALE_OFFLINE";
  if (input.phoneOnline === false) return "PHONE_TAILSCALE_OFFLINE";
  if (input.controllerReachable === false) return "CONTROLLER_NOT_RUNNING";
  if (input.revoked) return "DEVICE_REVOKED";
  if (!input.paired) return "PAIRING_REQUIRED";
  if (!input.authenticated) return "AUTHENTICATION_REQUIRED";
  if (input.phoneOnline === null || !input.liveTestCompleted) return "PHONE_TAILSCALE_LIVE_TEST_PENDING";
  return "CONNECTED";
}

export function connectionChecklist(): string {
  return [
    "Confirm this PC is online on Tailscale.",
    "Confirm the Android phone is online on Tailscale. The PC being online does not mean the phone is online.",
    "Enter the private controller URL. Do not use a public address.",
    "Start the controller only for the test, on loopback or the verified Tailscale address, and stop it afterward.",
    "Pair once, then check status, pause, and continue.",
    "Revoke and confirm the old credential is rejected.",
    "Replay a continue token and confirm it is rejected.",
  ].join("\n");
}

export function peerAllowed(remote: string, allowedPeer: string | null): boolean {
  if (remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1") return true;
  return allowedPeer !== null && remote === allowedPeer;
}

export function continuationAllowed(input: { status: string; tokenAccepted: boolean; headMatches: boolean }): string | null {
  if (input.status === "running") return "duplicate_rejected";
  if (!input.headMatches) return "checkpoint_rejected";
  if (!input.tokenAccepted) return "continuation_rejected";
  return null;
}
