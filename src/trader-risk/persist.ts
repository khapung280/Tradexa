import { existsSync, readFileSync } from "node:fs";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { isoUtc } from "../trader-entry/time.js";
import { DEFAULT_RISK_PATH, type RiskAssessment } from "./types.js";

export function writeRiskDocument(path: string, assessment: RiskAssessment, nowMs: number, ordersFile: string): RiskAssessment {
  const rec: RiskAssessment = {
    ...assessment,
    checked_at: isoUtc(nowMs),
    orders_file: ordersFile,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
  };
  atomicWriteJson(path, rec);
  return rec;
}

export function readRiskDocument(path = DEFAULT_RISK_PATH): RiskAssessment | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as RiskAssessment;
  } catch {
    return null;
  }
}
