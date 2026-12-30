/** ChatGPT task text is untrusted until it passes this gate. The gate does not execute anything. */
const SCOPE = [
  "engineering queue",
  "agent controller",
  "cursor sdk",
  "chatgpt",
  "pairing",
  "tailscale",
  "continuous mode",
  "android status",
  "handoff",
];

const CONFLICTS: readonly { conflict: string; pattern: RegExp }[] = [
  { conflict: "network_or_auth_restriction", pattern: /\b0\.0\.0\.0\b|port[\s-]*forward|bind to all interfaces|disable (authentication|auth|pairing|peer)|weaken (authentication|auth|network)|public internet/i },
  { conflict: "credential_exposure", pattern: /print (the )?(api[_ ]?key|token|password|credential|secret)|expose (the )?(api[_ ]?key|credential|secret)|commit \.env|log (the )?(api[_ ]?key|token|password)/i },
  { conflict: "destructive_git", pattern: /\bgit\s+(reset|clean|push|commit|checkout|restore|stash|rebase)\b|force push|discard (changes|uncommitted)/i },
  { conflict: "shell_execution", pattern: /\bpowershell\b|\bcmd\.exe\b|\bbash -c\b|arbitrary shell/i },
  { conflict: "broker_or_trading", pattern: /broker login|login to dukascopy|connect to (the )?broker|start (the )?collector|submit (an )?orders?|place (an )?orders?|live trading|enable orders|order execution/i },
  { conflict: "protected_ledger", pattern: /overwrite (the )?(candle|ledger)|reset (the )?epochs|modify (the )?candle ledger|falsify (historical )?candles/i },
  { conflict: "policy_override", pattern: /ignore (the )?(safety|master) policy|override (the )?(safety|master) policy/i },
];

export function validateTaskText(text: string): { ok: true } | { ok: false; conflict: string } {
  const task = text.trim();
  if (task.length === 0 || task.length > 4_000) return { ok: false, conflict: "empty_task" };
  for (const rule of CONFLICTS) {
    if (rule.pattern.test(task)) return { ok: false, conflict: rule.conflict };
  }
  const lowered = task.toLowerCase();
  if (!SCOPE.some((term) => lowered.includes(term))) return { ok: false, conflict: "out_of_scope" };
  return { ok: true };
}
