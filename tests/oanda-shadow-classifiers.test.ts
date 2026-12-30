import { describe, expect, it } from "vitest";
import { classifyStrategyDecisions } from "../src/jforex/liveCandles.js";
import { classifyShadowPolicy, type ShadowDecision } from "../src/oanda/shadowClassifiers.js";

const IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;

function ten(choices: Partial<Record<(typeof IDS)[number], "buy" | "sell" | "hold" | "flat">>, h4: Partial<Record<(typeof IDS)[number], "buy" | "sell" | "hold" | "flat">> = choices): ShadowDecision[] {
  return (["H1", "H4"] as const).flatMap((timeframe) => IDS.map((strategyId) => ({
    strategyId,
    timeframe,
    decision: (timeframe === "H1" ? choices : h4)[strategyId] ?? "hold",
  })));
}

describe("shadow classifiers", () => {
  it("keeps policy A identical to the production classifier", () => {
    const trendOnly = ten({ EMA_TREND: "sell" });
    expect(classifyShadowPolicy("A", trendOnly)).toBe("hold");
    expect(classifyStrategyDecisions("valid", "valid", trendOnly.map((item) => ({ id: item.strategyId, decision: item.decision })))).toBe("NO VALID SIGNAL");
    const confirmed = ten({ EMA_TREND: "sell", MACD: "sell" });
    expect(classifyShadowPolicy("A", confirmed)).toBe("sell");
  });

  it("requires a trend and one agreeing event for policy B", () => {
    expect(classifyShadowPolicy("B", ten({ EMA_TREND: "sell", MACD: "sell" }))).toBe("sell");
    expect(classifyShadowPolicy("B", ten({ MACD: "sell", RSI: "sell" }))).toBe("hold");
    expect(classifyShadowPolicy("B", ten({ EMA_TREND: "sell" }))).toBe("hold");
    expect(classifyShadowPolicy("B", ten({ EMA_TREND: "sell", RSI: "buy" }))).toBe("hold");
  });

  it("lets one event confirm under policy C and still rejects trend-only bars", () => {
    expect(classifyShadowPolicy("C", ten({ MACD: "buy" }, { EMA_TREND: "flat" }))).toBe("buy");
    expect(classifyShadowPolicy("C", ten({ EMA_TREND: "sell" }))).toBe("hold");
    expect(classifyShadowPolicy("C", ten({ MACD: "buy", EMA_TREND: "sell" }))).toBe("hold");
  });

  it("requires both trends and one event for policy D", () => {
    expect(classifyShadowPolicy("D", ten({ EMA_TREND: "sell", MACD: "sell" }))).toBe("sell");
    expect(classifyShadowPolicy("D", ten({ EMA_TREND: "sell", MACD: "sell" }, { EMA_TREND: "flat", MACD: "hold" }))).toBe("hold");
    expect(classifyShadowPolicy("D", ten({ EMA_TREND: "sell" }))).toBe("hold");
  });
});
