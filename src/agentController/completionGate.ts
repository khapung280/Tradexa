/** The controller is incomplete while any required gate is missing. */
export const COMPLETION_GATES = [
  "cursor_sdk_verified",
  "cursor_resume_tested",
  "automatic_continuation_demonstrated",
  "checkpoint_restart_survived",
  "tailscale_private_connection_verified",
  "pairing_revoke_replay_passed",
  "chatgpt_or_handoff_verified",
  "android_status_accurate",
  "required_tests_passed",
] as const;

export type CompletionGate = (typeof COMPLETION_GATES)[number];

export function completionDecision(evidence: Partial<Record<CompletionGate, boolean>>): { complete: boolean; missing: CompletionGate[] } {
  const missing = COMPLETION_GATES.filter((gate) => evidence[gate] !== true);
  return { complete: missing.length === 0, missing };
}
