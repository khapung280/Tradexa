import { parseNow } from "./clock.js";
import { TraderTimemachineError } from "./errors.js";
import { loadTimemachineChart } from "./fetch.js";
import { loadPlan } from "./plan.js";
import { readTimemachineDocument, writeTimemachineDocument } from "./persist.js";
import { renderChart, reportTimemachine } from "./report.js";
import { runTimemachine } from "./run.js";
import { DEFAULT_PLAN_PATH, DEFAULT_TM_PATH, type TmDocument } from "./types.js";

export type TraderTimemachineDashboard = {
  readonly result: TmDocument | null;
  readonly lines: readonly string[];
  readonly chart: readonly string[];
  readonly error: string | null;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly note: string;
};

export async function loadTraderTimemachineDashboard(input: {
  readonly nowMs: number;
  readonly env: NodeJS.ProcessEnv;
  readonly search: URLSearchParams;
  readonly allowNetwork: boolean;
  readonly planPath?: string;
  readonly writePath?: string;
}): Promise<TraderTimemachineDashboard> {
  const note = "Simulated replays are not historical observations and not a prediction. This page cannot submit an order or size a position.";
  try {
    if (input.search.get("mode") === "show") {
      const saved = readTimemachineDocument(input.writePath ?? DEFAULT_TM_PATH);
      return {
        result: saved,
        lines: reportTimemachine(saved),
        chart: renderChart(saved),
        error: null,
        ordersEnabled: false,
        executionAvailable: false,
        liveTrading: false,
        note,
      };
    }
    const nowText = input.search.get("now");
    const nowMs = nowText === null || nowText.trim() === "" ? input.nowMs : parseNow(nowText, input.nowMs);
    const plan = loadPlan({
      planPath: input.search.get("plan") ?? input.planPath ?? DEFAULT_PLAN_PATH,
      symbol: empty(input.search.get("symbol")),
      side: input.search.get("side") ?? "buy",
      date: empty(input.search.get("date")),
      entry: numberOrNull(input.search.get("entry")),
      stop: numberOrNull(input.search.get("stop")),
      target: numberOrNull(input.search.get("target")),
      entryTime: empty(input.search.get("entryTime") ?? input.search.get("entry-time")),
      setup: input.search.get("setup") ?? "orb",
      orMinutes: Number(input.search.get("orMinutes") ?? "15") || 15,
      stopRule: input.search.get("stopRule") ?? "auto",
      nowMs,
    });
    const chart = await loadTimemachineChart({
      symbol: plan.symbol,
      nowMs,
      planDate: plan.date,
      offline: empty(input.search.get("offline")),
      provider: empty(input.search.get("provider")) ?? (empty(input.search.get("offline")) === null ? "alpaca" : null),
      env: input.env,
      allowNetwork: input.allowNetwork,
    });
    const result = runTimemachine({
      chart,
      plan,
      nowMs,
      replays: Number(input.search.get("replays") ?? "10000") || 10000,
      seed: Number(input.search.get("seed") ?? "19") || 19,
      window: Number(input.search.get("window") ?? "2") || 2,
      until: empty(input.search.get("until")),
    });
    if (input.search.get("write") === "1") writeTimemachineDocument(input.writePath ?? DEFAULT_TM_PATH, result);
    return {
      result,
      lines: reportTimemachine(result),
      chart: renderChart(result),
      error: null,
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      note,
    };
  } catch (error) {
    return {
      result: null,
      lines: [],
      chart: [],
      error: error instanceof TraderTimemachineError || error instanceof Error ? error.message : "trader-timemachine failed",
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      note,
    };
  }
}

function empty(value: string | null): string | null {
  if (value === null || value.trim() === "") return null;
  return value;
}

function numberOrNull(value: string | null): number | null {
  if (value === null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
