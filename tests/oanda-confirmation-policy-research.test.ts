import { describe, expect, it } from "vitest";
import { classifyStrategyDecisions } from "../src/jforex/liveCandles.js";
import {
  autoAcceptTrendOnlyDiagnostic,
  classifyPhase28PolicyA,
  classifyPhase28PolicyB,
  classifyPhase28PolicyC,
  emptyPersistState,
  firstBarOfRun,
  persistEventDecisions,
  type Phase28IndicatorBar,
  type Phase28ResearchDecision,
} from "../src/oanda/confirmationPolicyResearch.js";

const IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;

function ten(
  choices: Partial<Record<(typeof IDS)[number], "buy" | "sell" | "hold" | "flat">>,
  h4: Partial<Record<(typeof IDS)[number], "buy" | "sell" | "hold" | "flat">> = choices,
): Phase28ResearchDecision[] {
  return (["H1", "H4"] as const).flatMap((timeframe) => IDS.map((strategyId) => ({
    strategyId,
    timeframe,
    decision: (timeframe === "H1" ? choices : h4)[strategyId] ?? "hold",
  })));
}

function bar(overrides: Partial<Phase28IndicatorBar> = {}): Phase28IndicatorBar {
  return {
    index: 20,
    timeMs: 1,
    open: 1,
    high: 1,
    low: 1,
    close: 1,
    volume: 1,
    ema20: 1.2,
    ema50: 1.1,
    ema200: 1.0,
    previousEma20: 1.19,
    previousEma50: 1.1,
    previousEma200: 1.0,
    previousClose: 1,
    rsi14: 45,
    previousRsi14: 44,
    macd: 0.2,
    macdSignal: 0.1,
    previousMacd: 0.15,
    previousMacdSignal: 0.1,
    ...overrides,
  };
}

describe("phase 28 confirmation policy research", () => {
  it("keeps policy A identical to the production classifier", () => {
    const trendOnly = ten({ EMA_TREND: "sell" });
    expect(classifyPhase28PolicyA(trendOnly)).toBe("hold");
    expect(classifyStrategyDecisions("valid", "valid", trendOnly.map((item) => ({ id: item.strategyId, decision: item.decision })))).toBe("NO VALID SIGNAL");
    const confirmed = ten({ EMA_TREND: "sell", MACD: "sell" });
    expect(classifyPhase28PolicyA(confirmed)).toBe("sell");
  });

  it("does not automatically accept EMA_TREND-only bars under policy B", () => {
    const trendOnly = ten({ EMA_TREND: "buy" });
    expect(autoAcceptTrendOnlyDiagnostic(trendOnly)).toBe("buy");
    expect(classifyPhase28PolicyB(trendOnly, "sell", "sell")).toBe("hold");
    expect(classifyPhase28PolicyB(trendOnly, "buy", "flat")).toBe("hold");
    expect(classifyPhase28PolicyB(trendOnly, "buy", "buy")).toBe("buy");
  });

  it("keeps existing policy A confirmations under policy B", () => {
    const confirmed = ten({ EMA_TREND: "sell", MACD: "sell" });
    expect(classifyPhase28PolicyB(confirmed, "buy", "buy")).toBe("sell");
  });

  it("persists an EMA crossover while EMA20 remains on the crossed side", () => {
    const start = persistEventDecisions(
      bar({ previousEma20: 1.09, previousEma50: 1.1, ema20: 1.11, ema50: 1.1 }),
      { EMA_CROSSOVER: "buy", EMA_TREND: "flat", RSI: "hold", MACD: "hold", EMA_RSI: "hold" },
      emptyPersistState(),
    );
    expect(start.decisions.EMA_CROSSOVER).toBe("buy");
    const held = persistEventDecisions(
      bar({ previousEma20: 1.11, previousEma50: 1.1, ema20: 1.12, ema50: 1.1 }),
      { EMA_CROSSOVER: "hold", EMA_TREND: "buy", RSI: "hold", MACD: "hold", EMA_RSI: "hold" },
      start.state,
    );
    expect(held.decisions.EMA_CROSSOVER).toBe("buy");
    const broken = persistEventDecisions(
      bar({ previousEma20: 1.12, previousEma50: 1.1, ema20: 1.09, ema50: 1.1 }),
      { EMA_CROSSOVER: "hold", EMA_TREND: "flat", RSI: "hold", MACD: "hold", EMA_RSI: "hold" },
      held.state,
    );
    expect(broken.decisions.EMA_CROSSOVER).toBe("hold");
  });

  it("applies the production classifier to persistent decisions under policy C", () => {
    const persistent = ten({ EMA_TREND: "buy", EMA_CROSSOVER: "buy" });
    expect(classifyPhase28PolicyC(persistent)).toBe("buy");
    expect(classifyPhase28PolicyC(ten({ EMA_TREND: "buy" }))).toBe("hold");
  });

  it("sends only the first bar of a same-direction run", () => {
    expect(firstBarOfRun(["hold", "buy", "buy", "hold", "buy", "sell", "sell"])).toEqual([
      "hold", "buy", "hold", "hold", "buy", "sell", "hold",
    ]);
  });
});
