import { TraderExitError } from "./errors.js";
import {
  addDec,
  centsFloor,
  centsHalfUp,
  cmpDec,
  divDec,
  formatMoney,
  formatPlain,
  formatRatio,
  halfUp,
  mulDec,
  parseDec,
  pythonRound,
  subDec,
  type Dec,
} from "./money.js";
import type { TraderExitStopRule, TraderExitTargetRule } from "./types.js";
import { ATR_BARS } from "./types.js";

const MIN_RISK_PCT = parseDec("0.05");
const WORDS: Record<number, string> = { 1: "one", 2: "two", 3: "three", 4: "four", 5: "five" };

export type ComputedPlan = {
  readonly entry: Dec;
  readonly stop: Dec;
  readonly stopLabel: string;
  readonly stopDetail: string;
  readonly target: Dec;
  readonly targetR: Dec;
  readonly targetLabel: string;
  readonly risk: Dec;
  readonly rewardRisk: Dec;
};

export function computePlan(input: {
  readonly entry: number | string;
  readonly stopRule: TraderExitStopRule;
  readonly stopParam: Dec | null;
  readonly targetRule: TraderExitTargetRule;
  readonly targetParam: Dec;
  readonly orHigh?: number | string | null;
  readonly orLow?: number | string | null;
  readonly atr?: number | null;
  readonly atrBars?: number | null;
}): ComputedPlan {
  const entry = centsHalfUp(input.entry);
  if (cmpDec(entry, parseDec(0)) <= 0) throw new TraderExitError("the entry price must be above $0");
  let raw: Dec;
  let label: string;
  let detail = "";
  if (input.stopRule === "or_mid" || input.stopRule === "or_low") {
    if (input.orHigh === null || input.orHigh === undefined || input.orLow === null || input.orLow === undefined) {
      throw new TraderExitError(`an ${input.stopRule.replace("_", "-")} stop needs the opening range (--or-high and --or-low)`);
    }
    const high = centsHalfUp(input.orHigh);
    const low = centsHalfUp(input.orLow);
    if (cmpDec(high, low) <= 0) {
      throw new TraderExitError(`the opening-range high ${formatMoney(high)} must be above its low ${formatMoney(low)}`);
    }
    if (input.stopRule === "or_mid") {
      raw = divDec(addDec(high, low), parseDec(2), 6);
      label = "opening-range midpoint";
      detail = `(${formatMoney(high)} + ${formatMoney(low)}) / 2 = $${formatPlain(raw)}`;
    } else {
      raw = low;
      label = "opening-range low";
    }
  } else if (input.stopRule === "price") {
    if (input.stopParam === null) throw new TraderExitError("--stop price:X needs a number above 0");
    raw = input.stopParam;
    label = "your price";
  } else if (input.stopRule === "pct") {
    if (input.stopParam === null) throw new TraderExitError("--stop pct:X needs a number above 0");
    raw = mulDec(entry, subDec(parseDec(1), divDec(input.stopParam, parseDec(100), 8)));
    label = `${formatPlain(input.stopParam)}% under the entry`;
    detail = `${formatMoney(entry)} x (1 - ${formatPlain(input.stopParam)}%) = $${formatPlain(raw)}`;
  } else if (input.stopRule === "atr") {
    if (input.atr === null || input.atr === undefined || input.atrBars === null || input.atrBars === undefined) {
      throw new TraderExitError("an atr stop needs the session's bars");
    }
    if (input.stopParam === null) throw new TraderExitError("--stop atr:K needs a number above 0");
    const atr = parseDec(pythonRound(input.atr, 6));
    raw = subDec(entry, mulDec(input.stopParam, atr));
    label = `${formatPlain(input.stopParam)} x ATR(${input.atrBars}) under the entry`;
    detail = `ATR $${formatPlain(halfUp(atr, 4))} over the ${input.atrBars} bars to the entry${input.atrBars < ATR_BARS ? " (fewer than 14 so far)" : ""}`;
  } else {
    throw new TraderExitError(`unknown stop rule ${JSON.stringify(input.stopRule)}`);
  }
  const stop = centsFloor(raw);
  if (cmpDec(stop, raw) !== 0) detail = detail === "" ? `$${formatPlain(raw)} rounded down` : `${detail}, rounded down`;
  if (cmpDec(stop, entry) >= 0) {
    throw new TraderExitError(`the stop ${formatMoney(stop)} (${label}) is at or above the entry ${formatMoney(entry)}: a long's stop goes under the entry`);
  }
  if (cmpDec(stop, parseDec(0)) <= 0) throw new TraderExitError(`the stop works out to ${formatMoney(stop)}: pick a stop above $0`);
  const risk = subDec(entry, stop);
  const floorRisk = divDec(mulDec(entry, MIN_RISK_PCT), parseDec(100), 8);
  if (cmpDec(risk, floorRisk) < 0) {
    throw new TraderExitError(
      `the stop is ${formatMoney(risk)} under the entry, less than 0.05% of the price (${formatMoney(centsHalfUp(floorRisk))} on ${formatMoney(entry)}): too tight to survive the spread, normal wiggle would stop you out. Widen it.`,
    );
  }
  let target: Dec;
  let targetLabel: string;
  let targetR: Dec;
  if (input.targetRule === "r") {
    target = centsHalfUp(addDec(entry, mulDec(input.targetParam, risk)));
    targetLabel = rLabel(input.targetParam);
    targetR = input.targetParam;
  } else {
    target = centsHalfUp(input.targetParam);
    targetLabel = "";
    targetR = parseDec(0);
  }
  if (cmpDec(target, entry) <= 0) {
    throw new TraderExitError(`the target ${formatMoney(target)} is at or below the entry ${formatMoney(entry)}: a long's target goes above it`);
  }
  const rewardRisk = halfUp(divDec(subDec(target, entry), risk, 8), 2);
  if (input.targetRule !== "r") {
    targetLabel = `your price (${formatRatio(rewardRisk)}R)`;
    targetR = rewardRisk;
  }
  return { entry, stop, stopLabel: label, stopDetail: detail, target, targetR, targetLabel, risk, rewardRisk };
}

function rLabel(multiple: Dec): string {
  const plain = formatPlain(multiple);
  const whole = Number(plain);
  const word = Number.isInteger(whole) ? (WORDS[whole] ?? plain) : plain;
  return `${plain}R (${word} times the risk)`;
}
