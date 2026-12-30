import { existsSync, readFileSync } from "node:fs";
import { TraderExitError } from "./errors.js";
import { DEFAULT_EXIT_CONFIG, type TraderExitConfig } from "./types.js";

export function parseExitHhmm(text: string, what: string): { hour: number; minute: number } {
  const match = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(text));
  if (match === null) throw new TraderExitError(`${what} wants a New York time like 15:55, not ${JSON.stringify(text)}`);
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) throw new TraderExitError(`${what} wants a New York time like 15:55, not ${JSON.stringify(text)}`);
  return { hour, minute };
}

export function readTraderExitConfig(path = "trader/config.json"): TraderExitConfig {
  const cfg = { ...DEFAULT_EXIT_CONFIG };
  if (!existsSync(path)) {
    parseExitHhmm(cfg.flatBy, "flat_by");
    return cfg;
  }
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderExitError(`${path} is not valid JSON: ${error instanceof Error ? error.message : "invalid"}`);
  }
  if (doc === null || typeof doc !== "object") throw new TraderExitError(`${path} is not valid JSON: expected an object`);
  const record = doc as Record<string, unknown>;
  const flatBy = typeof record.flat_by === "string" && record.flat_by.trim() !== "" ? record.flat_by : cfg.flatBy;
  const minRewardRisk = typeof record.min_reward_risk === "number" && Number.isFinite(record.min_reward_risk)
    ? record.min_reward_risk
    : cfg.minRewardRisk;
  parseExitHhmm(flatBy, "flat_by");
  return { flatBy, minRewardRisk };
}
