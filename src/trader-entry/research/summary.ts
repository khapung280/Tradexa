import type { Horizon } from "./outcomes.js";
import type { ReplayTrigger, SessionReplay } from "./replay.js";

export type HorizonSummary = {
  readonly horizon: Horizon;
  readonly complete: number;
  readonly incomplete: number;
  readonly followThrough: number;
  readonly recaptured: number;
  readonly meanForwardCloseReturnPct: number | null;
  readonly medianForwardCloseReturnPct: number | null;
  readonly meanMfePct: number | null;
  readonly medianMfePct: number | null;
  readonly meanMaePct: number | null;
  readonly medianMaePct: number | null;
};

export type ReplaySummary = {
  readonly setup: string;
  readonly interval: string;
  readonly symbol: string;
  readonly sessionsEvaluated: number;
  readonly sessionsSkipped: number;
  readonly skipReasons: Readonly<Record<string, number>>;
  readonly triggers: number;
  readonly horizons: readonly HorizonSummary[];
};

export function summarizeReplays(
  rows: readonly SessionReplay[],
  setup: string,
  interval: string,
  symbol: string,
): ReplaySummary {
  const scoped = rows.filter((row) => row.setup === setup && row.interval === interval && (symbol === "ALL" || row.symbol === symbol));
  const skipReasons: Record<string, number> = {};
  for (const row of scoped) {
    if (row.skipReason !== null) skipReasons[row.skipReason] = (skipReasons[row.skipReason] ?? 0) + 1;
  }
  const triggers = scoped.map((row) => row.trigger).filter((row): row is ReplayTrigger => row !== null);
  return {
    setup,
    interval,
    symbol,
    sessionsEvaluated: scoped.filter((row) => row.evaluated).length,
    sessionsSkipped: scoped.filter((row) => !row.evaluated).length,
    skipReasons,
    triggers: triggers.length,
    horizons: ([1, 3, 5, 10] as const).map((horizon) => summarizeHorizon(triggers, horizon)),
  };
}

function summarizeHorizon(triggers: readonly ReplayTrigger[], horizon: Horizon): HorizonSummary {
  const complete = triggers.map((trigger) => trigger.horizons.find((item) => item.horizon === horizon)).filter((item) => item?.complete === true);
  const incomplete = triggers.length - complete.length;
  const returns = complete.map((item) => item?.forwardCloseReturnPct).filter((value): value is number => value !== null && value !== undefined);
  const mfes = complete.map((item) => item?.mfePct).filter((value): value is number => value !== null && value !== undefined);
  const maes = complete.map((item) => item?.maePct).filter((value): value is number => value !== null && value !== undefined);
  return {
    horizon,
    complete: complete.length,
    incomplete,
    followThrough: complete.filter((item) => item?.followThrough === true).length,
    recaptured: complete.filter((item) => item?.recaptured === true).length,
    meanForwardCloseReturnPct: mean(returns),
    medianForwardCloseReturnPct: median(returns),
    meanMfePct: mean(mfes),
    medianMfePct: median(mfes),
    meanMaePct: mean(maes),
    medianMaePct: median(maes),
  };
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const left = sorted[mid - 1];
  const right = sorted[mid];
  if (left === undefined || right === undefined) return null;
  return (left + right) / 2;
}
