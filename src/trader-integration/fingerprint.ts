import { createHash } from "node:crypto";
import { fingerprint as orderFingerprint } from "../trader-risk/fingerprint.js";
import type { RiskOrder } from "../trader-risk/types.js";

export function planFingerprint(plan: Record<string, unknown>): string {
  const core = {
    symbol: String(plan.symbol ?? "").toUpperCase(),
    side: String(plan.side ?? "buy").toLowerCase(),
    date: String(plan.date ?? ""),
    entry: plan.entry ?? null,
    stop: plan.stop ?? null,
    target: plan.target ?? null,
    entry_time: plan.entry_time ?? null,
    entry_bar: plan.entry_bar ?? null,
    setup: plan.setup ?? null,
  };
  return createHash("sha256").update(canonical(core), "utf8").digest("hex").slice(0, 16);
}

export function riskOrderFingerprint(order: RiskOrder): string {
  return orderFingerprint(order);
}

function canonical(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return JSON.stringify(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return "null";
}
