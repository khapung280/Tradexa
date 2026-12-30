import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { aggregateOandaStrategyDecisions, type OandaStrategyDecision } from "../src/oanda/decisionAggregate.ts";
import { oandaEndpointAllowed } from "../src/oanda/marketData.ts";
import { assessPracticeOrderReadiness, readPracticeIntentKeys, recordPracticeIntent, type PracticeOrderReadinessInput } from "../src/oanda/orderReadiness.ts";
import { oandaPracticeReadEndpointAllowed } from "../src/oanda/practiceRead.ts";

const IDS = ["EMA_CROSSOVER", "EMA_TREND", "RSI", "MACD", "EMA_RSI"] as const;
const PROVENANCE = { provider: "oanda" as const, environment: "practice" as const, instrument: "EUR_USD" as const, priceComponent: "bid" as const, source: "oanda_rest_candle" as const };
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function decisions(sides: Partial<Record<(typeof IDS)[number], "buy" | "sell">>): OandaStrategyDecision[] {
  return (["H1", "H4"] as const).flatMap((timeframe) => IDS.map((strategyId) => ({
    strategyId,
    timeframe,
    decision: sides[strategyId] ?? "hold" as const,
    candleTimeUtc: "2026-12-15T15:00:00.000Z",
    evidence: "unit",
  })));
}

function aggregate(sides: Partial<Record<(typeof IDS)[number], "buy" | "sell">>) {
  return aggregateOandaStrategyDecisions({ provenance: PROVENANCE, hourlyStatus: "valid", fourHourStatus: "valid", decisions: decisions(sides) });
}

function ready(overrides: Partial<PracticeOrderReadinessInput> = {}): PracticeOrderReadinessInput {
  const base = aggregate({ RSI: "buy", MACD: "buy" });
  return {
    aggregate: base,
    evidenceStatus: "EVIDENCE_VALID",
    h1Freshness: "fresh",
    h4Freshness: "fresh",
    intelligenceDirection: null,
    risk: {
      summary: { currency: "USD", balance: 10_000, nav: 100_000, unrealizedPL: 0, marginUsed: 0, marginAvailable: 50_000, openTradeCount: { available: true, value: 0 } },
      instrument: { name: "EUR_USD", displayPrecision: 5, pipLocation: -4, minimumTradeSize: 1, tradeUnitsPrecision: 0, maximumOrderUnits: { available: true, value: 200_000 }, marginRate: { available: true, value: 0.02 } },
      riskPercent: 2,
      bid: 1.09990,
      ask: 1.10000,
      stopLossPrice: 1.09500,
      takeProfitPrice: 1.10500,
      quoteToAccountRate: null,
      accountObservedAtMs: Date.UTC(2026, 11, 15, 16, 0, 0),
      quoteObservedAtMs: Date.UTC(2026, 11, 15, 16, 0, 0),
      nowMs: Date.UTC(2026, 11, 15, 16, 0, 0),
      dailyLoss: { currency: "USD", loss: 0 },
      emergencyHalt: "separately_cleared",
      idempotencyKey: "practice-intent-001",
      existingIntentKeys: [],
    },
    ...overrides,
  };
}

describe("OANDA practice order readiness", () => {
  it("prepares a confirmed buy and a confirmed sell for review without authorizing execution", () => {
    const buy = assessPracticeOrderReadiness(ready());
    expect(buy.intentStatus).toBe("READY_FOR_MANUAL_REVIEW");
    expect(buy.direction).toBe("BUY");
    expect(buy.authorizationStatus).toBe("AWAITING_EXPLICIT_AUTHORIZATION");
    expect(buy.executionStatus).toBe("EXECUTION_DISABLED");
    expect(buy.orderSubmitted).toBe(false);
    expect(buy.orderFilled).toBe(false);
    expect(buy.orderAuthorized).toBe(false);
    const sellRisk = { ...ready().risk, bid: 1.10000, ask: 1.10010, stopLossPrice: 1.10500, takeProfitPrice: 1.09500 };
    const sell = assessPracticeOrderReadiness(ready({ aggregate: aggregate({ RSI: "sell", EMA_RSI: "sell" }), risk: sellRisk }));
    expect(sell.intentStatus).toBe("READY_FOR_MANUAL_REVIEW");
    expect(sell.direction).toBe("SELL");
    expect(sell.ordersEnabled).toBe(false);
    expect(sell.signalEligible).toBe(false);
    expect(sell.signalAuthorized).toBe(false);
  });

  it("rejects disagreement, no signal, an EMA-trend-only result, and invalid or stale evidence", () => {
    expect(assessPracticeOrderReadiness(ready({ aggregate: aggregate({ RSI: "buy", EMA_TREND: "sell" }) })).intentStatus).toBe("CANDIDATE_REJECTED");
    expect(assessPracticeOrderReadiness(ready({ aggregate: aggregate({}) })).intentStatus).toBe("NO_CANDIDATE");
    const trendOnly = assessPracticeOrderReadiness(ready({ aggregate: aggregate({ EMA_TREND: "sell" }) }));
    expect(trendOnly.intentStatus).toBe("CANDIDATE_REJECTED");
    expect(trendOnly.strategyReason).toBe("ema_trend_only");
    expect(assessPracticeOrderReadiness(ready({ evidenceStatus: "EVIDENCE_INVALID" })).blockingReasons).toContain("invalid_evidence");
    expect(assessPracticeOrderReadiness(ready({ h1Freshness: "stale" })).blockingReasons).toContain("stale_data");
    expect(assessPracticeOrderReadiness(ready({ h4Freshness: "incomplete" })).blockingReasons).toContain("incomplete_candle");
    expect(assessPracticeOrderReadiness(ready({ intelligenceDirection: "up", aggregate: aggregate({}) })).direction).toBeNull();
  });

  it("blocks risk failures, a halt, a duplicate key, and missing account inputs", () => {
    const halted = assessPracticeOrderReadiness(ready({ risk: { ...ready().risk, emergencyHalt: "fail_closed" } }));
    expect(halted.intentStatus).toBe("RISK_BLOCKED");
    expect(halted.blockingReasons).toContain("emergency_halt");
    const duplicate = assessPracticeOrderReadiness(ready({ risk: { ...ready().risk, existingIntentKeys: ["practice-intent-001"] } }));
    expect(duplicate.blockingReasons).toContain("duplicate_intent");
    const missing = assessPracticeOrderReadiness(ready({
      risk: { ...ready().risk, summary: { ...ready().risk.summary, currency: "US" }, dailyLoss: { currency: "US", loss: 0 } },
    }));
    expect(missing.intentStatus).toBe("RISK_BLOCKED");
    expect(missing.orderAuthorized).toBe(false);
    expect(missing.orderSubmitted).toBe(false);
  });

  it("records one review intent and refuses a second copy or a candle-ledger path", () => {
    const directory = mkdtempSync(join(tmpdir(), "tradexa-oanda-intent-"));
    directories.push(directory);
    const path = join(directory, "intents.json");
    const first = recordPracticeIntent(path, { idempotencyKey: "practice-intent-001", intentStatus: "READY_FOR_MANUAL_REVIEW", recordedAtMs: 1 });
    const second = recordPracticeIntent(path, { idempotencyKey: "practice-intent-001", intentStatus: "READY_FOR_MANUAL_REVIEW", recordedAtMs: 2 });
    expect(first).toEqual({ ok: true, duplicate: false });
    expect(second).toEqual({ ok: true, duplicate: true });
    expect(readPracticeIntentKeys(path)).toEqual(["practice-intent-001"]);
    const protectedPath = join(directory, "oanda-practice-candles", "eurusd-bid.jsonl");
    expect(recordPracticeIntent(protectedPath, { idempotencyKey: "practice-intent-002", intentStatus: "READY_FOR_MANUAL_REVIEW", recordedAtMs: 3 })).toEqual({ ok: false, reason: "protected_path" });
    expect(existsSync(protectedPath)).toBe(false);
    expect(oandaEndpointAllowed("POST", "/v3/accounts/x/orders")).toBe(false);
    expect(oandaPracticeReadEndpointAllowed("POST", new URL("https://api-fxpractice.oanda.com/v3/accounts/x/orders"))).toBe(false);
  });
});
