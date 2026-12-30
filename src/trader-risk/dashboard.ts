import { parseNow } from "../trader-entry/time.js";
import { TraderEntryError } from "../trader-entry/errors.js";
import { TraderRiskError } from "./errors.js";
import { readRiskDocument } from "./persist.js";
import { report } from "./report.js";
import { assessFromFiles } from "./run.js";
import {
  DEFAULT_BROKER_PATH,
  DEFAULT_CONFIG_PATH,
  DEFAULT_ORDERS_PATH,
  DEFAULT_PORTFOLIO_PATH,
  DEFAULT_PRICES_PATH,
  DEFAULT_RISK_PATH,
  type RiskAssessment,
} from "./types.js";

export type TraderRiskDashboard = {
  readonly assessment: RiskAssessment | null;
  readonly saved: RiskAssessment | null;
  readonly lines: readonly string[];
  readonly error: string | null;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly note: string;
};

const NOTE = "Pre-trade risk check only. A PASS is not a recommendation or authorization. This page cannot approve, submit, or execute an order.";

export function loadTraderRiskDashboard(input: {
  readonly nowMs: number;
  readonly search: URLSearchParams;
  readonly ordersPath?: string;
  readonly configPath?: string;
  readonly portfolioPath?: string;
  readonly pricesPath?: string;
  readonly statePath?: string;
  readonly riskPath?: string;
}): TraderRiskDashboard {
  const riskPath = input.riskPath ?? DEFAULT_RISK_PATH;
  const saved = readRiskDocument(riskPath);
  try {
    const nowText = input.search.get("now");
    const nowMs = nowText === null || nowText.trim() === "" ? input.nowMs : parseNow(nowText, input.nowMs);
    const assessment = assessFromFiles({
      ordersPath: input.search.get("orders") ?? input.ordersPath ?? DEFAULT_ORDERS_PATH,
      configPath: input.search.get("config") ?? input.configPath ?? DEFAULT_CONFIG_PATH,
      portfolioPath: input.search.get("portfolio") ?? input.portfolioPath ?? DEFAULT_PORTFOLIO_PATH,
      pricesPath: input.search.get("prices") ?? input.pricesPath ?? DEFAULT_PRICES_PATH,
      statePath: input.search.get("state") ?? input.statePath ?? DEFAULT_BROKER_PATH,
      outPath: riskPath,
      nowText,
      today: input.search.get("today"),
      write: false,
      nowMs,
    });
    return {
      assessment,
      saved,
      lines: report(assessment).split("\n"),
      error: null,
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      note: NOTE,
    };
  } catch (error) {
    return {
      assessment: null,
      saved,
      lines: saved === null ? [] : report(saved).split("\n"),
      error: error instanceof TraderRiskError || error instanceof TraderEntryError || error instanceof Error
        ? error.message
        : "trader-risk failed",
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      note: NOTE,
    };
  }
}
