import { usEquityRegularCloseLocal } from "../data/session.js";
import { newYorkParts } from "../data/time.js";
import type { StockTradePlanConfig } from "../config/tradePlan.js";
import { isRegularSessionTimestamp, newYorkDateKey, sessionSlotMinutes } from "../scanner/candles.js";
import type { StockSetupType } from "../scanner/types.js";
import type { StockCandle } from "../types/market.js";
import type { StockTradePlan } from "../exit/types.js";
import type { StockFillResolution, StockHistoricalTrade } from "./types.js";

export function simulateHistoricalTrade(input: {
  signalId: string;
  setupType: StockSetupType;
  triggerCandleTimestampUtc: string;
  plan: StockTradePlan;
  candles5m: readonly StockCandle[];
  candles1d: readonly StockCandle[];
  config: StockTradePlanConfig;
  slippagePerShare: number;
  modeledSpread: number;
}): StockHistoricalTrade {
  const plannedEntry = input.plan.entryPrice;
  const stopLoss = input.plan.stopLoss;
  const takeProfit = input.plan.takeProfit;
  const targetR = input.plan.rewardToRisk;
  if (plannedEntry === null || stopLoss === null || takeProfit === null || targetR === null || input.plan.riskPerShare === null) {
    return unfilled(input, "Phase 4 plan prices are missing. No fill was invented.");
  }
  const fill = nextFill(input);
  if (fill === null) {
    return unfilled(input, "The next eligible bar is missing. No simulated fill was invented.");
  }
  const fillPrice = fill.price + input.slippagePerShare + input.modeledSpread / 2;
  if (!(fillPrice > stopLoss) || fillPrice >= takeProfit) {
    return unfilled(input, "The next eligible open was already through the stop or target. No simulated fill was taken.");
  }
  const path = subsequentPath(input, fill);
  let mfe = 0;
  let mae = 0;
  const source = [input.triggerCandleTimestampUtc, fill.timestampUtc];
  for (const candle of path) {
    source.push(candle.timestampUtc);
    mfe = Math.max(mfe, candle.high - fillPrice);
    mae = Math.max(mae, fillPrice - candle.low);
    const stopHit = candle.low <= stopLoss || candle.open <= stopLoss;
    const targetHit = candle.high >= takeProfit || candle.open >= takeProfit;
    if (candle.open <= stopLoss) {
      const exitPrice = candle.open - input.slippagePerShare;
      return filled(input, fill, fillPrice, "stop", candle.timestampUtc, exitPrice, mfe, mae, source, true, targetHit, "Price gapped through the stop. Fill uses the available open after slippage.");
    }
    if (stopHit && targetHit) {
      const exitPrice = stopLoss - input.slippagePerShare;
      return filled(input, fill, fillPrice, "stop", candle.timestampUtc, exitPrice, mfe, mae, source, false, true, "The same candle touched stop and target. Lower-resolution data cannot order the touches, so stop is assumed first.");
    }
    if (stopHit) {
      return filled(input, fill, fillPrice, "stop", candle.timestampUtc, stopLoss - input.slippagePerShare, mfe, mae, source, false, false, "Stop Loss was touched.");
    }
    if (targetHit) {
      const exitPrice = candle.open >= takeProfit ? candle.open - input.slippagePerShare : takeProfit - input.slippagePerShare;
      return filled(input, fill, fillPrice, "target", candle.timestampUtc, exitPrice, mfe, mae, source, false, candle.open >= takeProfit, "Take Profit was touched.");
    }
    if (timeExitDue(input.setupType, candle, input.config)) {
      return filled(input, fill, fillPrice, "time", candle.timestampUtc, candle.close - input.slippagePerShare, mfe, mae, source, false, false, "The configured session holding rule closed the trade.");
    }
  }
  const last = path[path.length - 1];
  if (last === undefined) {
    return unfilled(input, "No subsequent candle existed after the simulated fill.");
  }
  const endNote = input.setupType === "opening_range_breakout"
    ? "Neither stop nor target occurred before the end of the available opening-range session candles. The 15:55 cutoff was not applied to later sessions."
    : "Neither stop nor target occurred before the end of available history. Daily setups do not use the opening-range 15:55 flatten rule.";
  return filled(input, fill, fillPrice, "time", last.timestampUtc, last.close - input.slippagePerShare, mfe, mae, source, false, false, endNote);
}

function nextFill(input: {
  setupType: StockSetupType;
  triggerCandleTimestampUtc: string;
  candles5m: readonly StockCandle[];
  candles1d: readonly StockCandle[];
}): { timestampUtc: string; price: number; resolution: StockFillResolution } | null {
  if (input.setupType === "opening_range_breakout") {
    const triggerMs = Date.parse(input.triggerCandleTimestampUtc);
    const next = input.candles5m
      .filter((candle) => Date.parse(candle.timestampUtc) >= triggerMs + 300_000 && isRegularSessionTimestamp(candle.timestampUtc))
      .sort((left, right) => Date.parse(left.timestampUtc) - Date.parse(right.timestampUtc))[0];
    if (next === undefined || Date.parse(next.timestampUtc) !== triggerMs + 300_000) {
      return null;
    }
    return { timestampUtc: next.timestampUtc, price: next.open, resolution: "next_5m_open" };
  }
  const triggerDate = newYorkDateKey(input.triggerCandleTimestampUtc);
  const nextSessionBar = input.candles5m
    .filter((candle) => {
      const dateKey = newYorkDateKey(candle.timestampUtc);
      return dateKey !== null && triggerDate !== null && dateKey > triggerDate && isRegularSessionTimestamp(candle.timestampUtc);
    })
    .sort((left, right) => Date.parse(left.timestampUtc) - Date.parse(right.timestampUtc))[0];
  if (nextSessionBar !== undefined) {
    return { timestampUtc: nextSessionBar.timestampUtc, price: nextSessionBar.open, resolution: "next_session_5m_open" };
  }
  const nextDaily = input.candles1d
    .filter((candle) => {
      const dateKey = newYorkDateKey(candle.timestampUtc);
      return dateKey !== null && triggerDate !== null && dateKey > triggerDate;
    })
    .sort((left, right) => Date.parse(left.timestampUtc) - Date.parse(right.timestampUtc))[0];
  if (nextDaily === undefined) {
    return null;
  }
  return { timestampUtc: nextDaily.timestampUtc, price: nextDaily.open, resolution: "next_daily_open_lower_resolution" };
}

function subsequentPath(
  input: {
    setupType: StockSetupType;
    candles5m: readonly StockCandle[];
    candles1d: readonly StockCandle[];
  },
  fill: { timestampUtc: string; resolution: StockFillResolution },
): StockCandle[] {
  if (fill.resolution === "next_daily_open_lower_resolution") {
    return input.candles1d
      .filter((candle) => Date.parse(candle.timestampUtc) >= Date.parse(fill.timestampUtc))
      .sort((left, right) => Date.parse(left.timestampUtc) - Date.parse(right.timestampUtc));
  }
  const fillDate = newYorkDateKey(fill.timestampUtc);
  return input.candles5m
    .filter((candle) => {
      if (Date.parse(candle.timestampUtc) < Date.parse(fill.timestampUtc) || !isRegularSessionTimestamp(candle.timestampUtc)) {
        return false;
      }
      if (input.setupType === "opening_range_breakout") {
        return newYorkDateKey(candle.timestampUtc) === fillDate;
      }
      return true;
    })
    .sort((left, right) => Date.parse(left.timestampUtc) - Date.parse(right.timestampUtc));
}

function timeExitDue(setupType: StockSetupType, candle: StockCandle, config: StockTradePlanConfig): boolean {
  if (setupType !== "opening_range_breakout") {
    return false;
  }
  const parts = newYorkParts(Date.parse(candle.timestampUtc));
  const slot = sessionSlotMinutes(candle.timestampUtc);
  if (parts === null || slot === null) {
    return false;
  }
  const cutoff = cutoffMinutes(config.tradingSessionCutoff);
  const close = usEquityRegularCloseLocal(parts.dateKey) === "13:00" ? 13 * 60 : 16 * 60;
  const limit = cutoff === null ? close : Math.min(cutoff, close);
  return slot + 5 >= limit;
}

function cutoffMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match === null ? null : Number(match[1]) * 60 + Number(match[2]);
}

function unfilled(
  input: {
    signalId: string;
    setupType: StockSetupType;
    triggerCandleTimestampUtc: string;
    plan: StockTradePlan;
    slippagePerShare: number;
    modeledSpread: number;
  },
  note: string,
): StockHistoricalTrade {
  return {
    tradeId: `TSLA|hist|${input.signalId}|unfilled`,
    signalId: input.signalId,
    symbol: "TSLA",
    setupType: input.setupType,
    triggerCandleTimestampUtc: input.triggerCandleTimestampUtc,
    planId: input.plan.planId,
    plannedEntry: input.plan.entryPrice ?? 0,
    stopLoss: input.plan.stopLoss ?? 0,
    takeProfit: input.plan.takeProfit ?? 0,
    targetR: input.plan.rewardToRisk ?? 0,
    fillStatus: "unfilled",
    fillResolution: null,
    fillTimestampUtc: null,
    fillPrice: null,
    exitReason: "unfilled",
    exitTimestampUtc: null,
    exitPrice: null,
    rMultiple: null,
    netRAfterCosts: null,
    mfe: null,
    mae: null,
    holdingMs: null,
    ambiguousSameCandle: false,
    gapThroughStop: false,
    costAssumption: costNote(input.slippagePerShare, input.modeledSpread),
    sourceCandleTimestamps: [input.triggerCandleTimestampUtc],
    note,
  };
}

function filled(
  input: {
    signalId: string;
    setupType: StockSetupType;
    triggerCandleTimestampUtc: string;
    plan: StockTradePlan;
    config: StockTradePlanConfig;
    slippagePerShare: number;
    modeledSpread: number;
  },
  fill: { timestampUtc: string; resolution: StockFillResolution },
  fillPrice: number,
  exitReason: "stop" | "target" | "time",
  exitTimestampUtc: string,
  exitPrice: number,
  mfe: number,
  mae: number,
  source: readonly string[],
  gapThroughStop: boolean,
  ambiguousSameCandle: boolean,
  note: string,
): StockHistoricalTrade {
  const risk = input.plan.riskPerShare ?? 0;
  const fees = input.config.feePerShare * 2;
  const gross = exitPrice - fillPrice;
  const net = gross - fees;
  return {
    tradeId: `TSLA|hist|${input.signalId}|${fill.timestampUtc}`,
    signalId: input.signalId,
    symbol: "TSLA",
    setupType: input.setupType,
    triggerCandleTimestampUtc: input.triggerCandleTimestampUtc,
    planId: input.plan.planId,
    plannedEntry: input.plan.entryPrice ?? fillPrice,
    stopLoss: input.plan.stopLoss ?? 0,
    takeProfit: input.plan.takeProfit ?? 0,
    targetR: input.plan.rewardToRisk ?? 0,
    fillStatus: "filled",
    fillResolution: fill.resolution,
    fillTimestampUtc: fill.timestampUtc,
    fillPrice,
    exitReason,
    exitTimestampUtc,
    exitPrice,
    rMultiple: risk > 0 ? gross / risk : null,
    netRAfterCosts: risk > 0 ? net / risk : null,
    mfe,
    mae,
    holdingMs: Date.parse(exitTimestampUtc) - Date.parse(fill.timestampUtc),
    ambiguousSameCandle,
    gapThroughStop,
    costAssumption: costNote(input.slippagePerShare, input.modeledSpread),
    sourceCandleTimestamps: source,
    note,
  };
}

function costNote(slippagePerShare: number, modeledSpread: number): string {
  return `Slippage ${slippagePerShare} per share. Modeled spread ${modeledSpread} is not an observed historical bid/ask.`;
}
