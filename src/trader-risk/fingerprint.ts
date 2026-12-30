import { createHash } from "node:crypto";
import { ALPACA_FIELDS, type RiskOrder } from "./types.js";

export function fingerprint(order: RiskOrder): string {
  const core: Record<string, unknown> = {};
  for (const key of ALPACA_FIELDS) {
    if (key in order && order[key] !== null && order[key] !== undefined) core[key] = order[key];
  }
  return createHash("sha256").update(canonicalJson(core), "utf8").digest("hex").slice(0, 16);
}

export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return JSON.stringify(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(",")}}`;
  }
  return "null";
}
