import { newYorkStamp, parseNow } from "../trader-entry/time.js";
import type { TraderEntryChartProvider } from "../trader-entry/provider/contract.js";
import { describeTraderExit } from "./describe.js";
import { TraderExitError } from "./errors.js";
import { buildTraderExitPlan } from "./plan.js";
import { readPlanDocument } from "./persist.js";
import type { TraderExitPlan } from "./types.js";

export type TraderExitDashboard = {
  readonly plan: TraderExitPlan | null;
  readonly saved: TraderExitPlan | null;
  readonly warnings: readonly string[];
  readonly lines: readonly string[];
  readonly error: string | null;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly note: string;
};

export async function loadTraderExitDashboard(input: {
  readonly nowMs: number;
  readonly env: NodeJS.ProcessEnv;
  readonly search: URLSearchParams;
  readonly allowNetwork: boolean;
  readonly provider?: TraderEntryChartProvider;
  readonly writePath?: string;
  readonly entryPath?: string;
  readonly configPath?: string;
  readonly planPath?: string;
}): Promise<TraderExitDashboard> {
  const nowText = input.search.get("now");
  const replayMs = nowText === null || nowText.trim() === "" ? input.nowMs : parseNow(nowText, input.nowMs);
  const planPath = input.planPath ?? "trader/plan.json";
  const saved = (() => {
    try {
      return readPlanDocument(planPath);
    } catch {
      return null;
    }
  })();
  const mode = input.search.get("mode") === "show" ? "show" : "plan";
  if (mode === "show") {
    const today = newYorkStamp(replayMs)?.dateKey;
    const warnings = saved !== null && today !== undefined && saved.date !== today
      ? [`this plan is for ${saved.date}, not today (${today}).`]
      : [];
    return {
      plan: saved,
      saved,
      warnings,
      lines: saved === null ? [] : describeTraderExit({
        ...saved,
        setup: saved.setup ?? "orb",
        interval: saved.interval ?? "5m",
        stop_label: saved.stop_label ?? "",
        target_label: saved.target_label ?? "",
      }),
      error: saved === null ? `No plan at ${planPath} yet.` : null,
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      note: "A stop is a plan, not a guaranteed execution price. This page cannot submit an order, size a position, or print P&L.",
    };
  }
  try {
    const symbol = emptyToNull(input.search.get("symbol"));
    const built = await buildTraderExitPlan({
      fromPath: symbol === null ? (input.search.get("from") ?? input.entryPath ?? null) : null,
      symbol,
      entry: numberQuery(input.search.get("entry")),
      orHigh: numberQuery(input.search.get("orHigh") ?? input.search.get("or-high")),
      orLow: numberQuery(input.search.get("orLow") ?? input.search.get("or-low")),
      orMinutes: intQuery(input.search.get("orMinutes") ?? input.search.get("or-minutes")) ?? 15,
      setup: emptyToNull(input.search.get("setup")),
      date: emptyToNull(input.search.get("date")),
      time: emptyToNull(input.search.get("time")),
      entryBar: intQuery(input.search.get("entryBar") ?? input.search.get("entry-bar")),
      interval: emptyToNull(input.search.get("interval")),
      side: input.search.get("side") ?? "buy",
      stop: emptyToNull(input.search.get("stop")),
      target: emptyToNull(input.search.get("target")),
      flatBy: emptyToNull(input.search.get("flatBy") ?? input.search.get("flat-by")),
      configPath: input.configPath ?? "trader/config.json",
      offline: emptyToNull(input.search.get("offline")),
      providerName: emptyToNull(input.search.get("provider")),
      nowText,
      nowMs: replayMs,
      writePath: input.search.get("write") === "1" ? (input.writePath ?? planPath) : null,
      existingPlanPath: planPath,
      env: input.env,
      allowNetwork: input.allowNetwork,
      ...(input.provider !== undefined ? { chartProvider: input.provider } : {}),
    });
    return {
      plan: built.plan,
      saved: readPlanDocument(planPath),
      warnings: built.warnings,
      lines: built.lines,
      error: null,
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      note: "A stop is a plan, not a guaranteed execution price. This page cannot submit an order, size a position, or print P&L.",
    };
  } catch (error) {
    return {
      plan: null,
      saved,
      warnings: [],
      lines: [],
      error: error instanceof TraderExitError || error instanceof Error ? error.message : "trader-exit failed",
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      note: "A stop is a plan, not a guaranteed execution price. This page cannot submit an order, size a position, or print P&L.",
    };
  }
}

function emptyToNull(value: string | null): string | null {
  if (value === null || value.trim() === "") return null;
  return value;
}

function numberQuery(value: string | null): number | null {
  if (value === null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function intQuery(value: string | null): number | null {
  const parsed = numberQuery(value);
  if (parsed === null || !Number.isInteger(parsed)) return null;
  return parsed;
}
