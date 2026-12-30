import type { SlottedBar } from "../candles.js";

export const HORIZONS = [1, 3, 5, 10] as const;
export type Horizon = (typeof HORIZONS)[number];

export type HorizonOutcome = {
  readonly horizon: Horizon;
  readonly complete: boolean;
  readonly incompleteReason: string | null;
  readonly barsAvailable: number;
  readonly forwardCloseReturnPct: number | null;
  readonly mfePct: number | null;
  readonly maePct: number | null;
  readonly recaptured: boolean | null;
  readonly followThrough: boolean | null;
};

export function measureHorizons(input: {
  readonly triggerClose: number;
  readonly level: number;
  readonly followUp: readonly SlottedBar[];
}): HorizonOutcome[] {
  return HORIZONS.map((horizon) => measureHorizon(input.triggerClose, input.level, input.followUp, horizon));
}

function measureHorizon(
  triggerClose: number,
  level: number,
  followUp: readonly SlottedBar[],
  horizon: Horizon,
): HorizonOutcome {
  const available = followUp.slice(0, horizon);
  if (available.length < horizon) {
    return {
      horizon,
      complete: false,
      incompleteReason: available.length === 0 ? "no_follow_up_candles" : "missing_or_session_end",
      barsAvailable: available.length,
      forwardCloseReturnPct: null,
      mfePct: null,
      maePct: null,
      recaptured: available.length === 0 ? null : available.some((bar) => bar.c <= level),
      followThrough: null,
    };
  }
  const last = available[available.length - 1];
  if (last === undefined) {
    return {
      horizon,
      complete: false,
      incompleteReason: "no_follow_up_candles",
      barsAvailable: 0,
      forwardCloseReturnPct: null,
      mfePct: null,
      maePct: null,
      recaptured: null,
      followThrough: null,
    };
  }
  const maxHigh = Math.max(...available.map((bar) => bar.h));
  const minLow = Math.min(...available.map((bar) => bar.l));
  return {
    horizon,
    complete: true,
    incompleteReason: null,
    barsAvailable: available.length,
    forwardCloseReturnPct: pct(last.c, triggerClose),
    mfePct: pct(maxHigh, triggerClose),
    maePct: pct(minLow, triggerClose),
    recaptured: available.some((bar) => bar.c <= level),
    followThrough: last.c > level,
  };
}

function pct(price: number, reference: number): number {
  return ((price / reference) - 1) * 100;
}
