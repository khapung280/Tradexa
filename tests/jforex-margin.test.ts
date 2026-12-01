import { describe, expect, it } from "vitest";
import { convertLots, EURUSD_SDK_DEFAULT_SPEC } from "../src/jforex/amount.ts";
import {
  indicativeMedianPipCost,
  QUOTE_MAX_AGE_MS,
  validateAdverseUsdToChf,
} from "../src/jforex/conversion.ts";
import { assessRequiredMargin, documentedUseOfLeveragePercent } from "../src/jforex/margin.ts";
import { evaluateDemoRiskGate, type GateInput } from "../src/jforex/riskGate.ts";
import { calculateRisk } from "../src/risk/calculate.ts";

const NOW = Date.UTC(2026, 10, 20, 10, 0, 0);
const LIVE_MEDIAN = 0.84134;

describe("documented margin identities", () => {
  it("calculates use of leverage from used margin and equity", () => {
    expect(documentedUseOfLeveragePercent(0, 10_000)).toEqual({
      classification: "documented_calculation",
      percent: 0,
      formula: "used_margin_over_equity_times_100",
    });
    expect(documentedUseOfLeveragePercent(2_500, 10_000).percent).toBe(25);
  });

  it("does not turn missing equity into zero margin use", () => {
    expect(documentedUseOfLeveragePercent(0, null).reason).toBe("missing_equity");
    expect(documentedUseOfLeveragePercent(0, 0).reason).toBe("missing_equity");
    expect(documentedUseOfLeveragePercent(null, 10_000).reason).toBe("missing_used_margin");
  });

  it("leaves proposed-order margin unknown when leverage units or the formula are not available", () => {
    expect(assessRequiredMargin({
      accountFresh: false,
      conversionKnown: true,
      instrumentLeverageUnitKnown: true,
    }).reason).toBe("stale_account");
    expect(assessRequiredMargin({
      accountFresh: true,
      conversionKnown: false,
      instrumentLeverageUnitKnown: true,
    }).reason).toBe("missing_conversion");
    const unknownUnit = assessRequiredMargin({
      accountFresh: true,
      conversionKnown: true,
      instrumentLeverageUnitKnown: false,
    });
    expect(unknownUnit).toEqual({
      classification: "unknown",
      reason: "instrument_leverage_unit_undocumented",
      normalMargin: null,
      weekendMargin: null,
      marginCurrency: null,
    });
    const noMethod = assessRequiredMargin({
      accountFresh: true,
      conversionKnown: true,
      instrumentLeverageUnitKnown: true,
    });
    expect(noMethod.classification).toBe("unknown");
    expect(noMethod.reason).toBe("no_required_margin_method");
    expect(noMethod.normalMargin).toBeNull();
    expect(noMethod.weekendMargin).toBeNull();
  });
});

describe("CHF conversion", () => {
  const ask = {
    rate: LIVE_MEDIAN,
    from: "USD",
    to: "CHF",
    side: "ask" as const,
    timestamp: NOW,
    nowMs: NOW,
    maxAgeMs: QUOTE_MAX_AGE_MS,
    pipPrice: 0.0001,
  };

  it("converts one EURUSD pip into CHF per base unit and per standard lot", () => {
    const result = validateAdverseUsdToChf(ask);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.direction).toBe("USD_to_CHF");
    expect(result.pipCostPerBaseUnitChf).toBeCloseTo(0.000084134, 12);
    expect(result.pipCostPerStandardLotChf).toBeCloseTo(8.4134, 8);
    expect(Math.abs(result.pipCostPerStandardLotChf - 8.4134)).toBeLessThan(1e-9);
  });

  it("rejects a missing, stale, future, inverted, or non-adverse rate", () => {
    expect(validateAdverseUsdToChf({ ...ask, rate: null }).reason).toBe("invalid_rate");
    expect(validateAdverseUsdToChf({ ...ask, rate: 0 }).reason).toBe("invalid_rate");
    expect(validateAdverseUsdToChf({ ...ask, rate: -1 }).reason).toBe("invalid_rate");
    expect(validateAdverseUsdToChf({ ...ask, rate: Number.NaN }).reason).toBe("invalid_rate");
    expect(validateAdverseUsdToChf({ ...ask, rate: Number.POSITIVE_INFINITY }).reason).toBe("invalid_rate");
    expect(validateAdverseUsdToChf({ ...ask, timestamp: NOW - 16_000 }).reason).toBe("stale_rate");
    expect(validateAdverseUsdToChf({ ...ask, timestamp: NOW + 10_000 }).reason).toBe("future_timestamp");
    expect(validateAdverseUsdToChf({ ...ask, from: "CHF", to: "USD" }).reason).toBe("wrong_direction");
    expect(validateAdverseUsdToChf({ ...ask, side: "median" }).reason).toBe("non_adverse_side");
    expect(validateAdverseUsdToChf({ ...ask, side: "bid" }).reason).toBe("non_adverse_side");
    expect(indicativeMedianPipCost(0.0001, LIVE_MEDIAN).classification).toBe("indicative_estimate");
  });
});

describe("CHF risk sizing", () => {
  it("matches an independent CHF equation for 0.01, 0.1, and 1.0 lots", () => {
    const cases = [
      { stopLossPips: 1_000, lots: 0.01, apiAmount: "0.001", baseUnits: "1000" },
      { stopLossPips: 100, lots: 0.1, apiAmount: "0.01", baseUnits: "10000" },
      { stopLossPips: 10, lots: 1, apiAmount: "0.1", baseUnits: "100000" },
    ];
    for (const item of cases) {
      const pipPerLot = 100_000 * 0.0001 * 1;
      const riskAmount = 10_000 * 0.01;
      const independentLots = riskAmount / (item.stopLossPips * pipPerLot);
      const result = calculateRisk({
        accountBalance: 10_000,
        riskPercent: 1,
        pair: "EURUSD",
        stopLossPips: item.stopLossPips,
        accountCurrency: "CHF",
        quoteToAccountRate: 1,
      });
      expect(result.ok).toBe(true);
      if (!result.ok) {
        continue;
      }
      expect(result.riskAmount).toBe(100);
      expect(result.pipValueAccountPerLot).toBe(10);
      expect(result.positionSizeLots).toBeCloseTo(independentLots, 12);
      expect(result.positionSizeLots).toBeCloseTo(item.lots, 12);
      expect(convertLots(item.lots, EURUSD_SDK_DEFAULT_SPEC)).toMatchObject({
        ok: true,
        baseUnits: item.baseUnits,
        apiAmount: item.apiAmount,
      });
    }
  });

  it("rejects a missing conversion, a risk above the cap, and a size above the lot cap", () => {
    expect(calculateRisk({
      accountBalance: 10_000,
      riskPercent: 1,
      pair: "EURUSD",
      stopLossPips: 50,
      accountCurrency: "CHF",
    })).toEqual({ ok: false, error: "conversion_required" });
    expect(calculateRisk({
      accountBalance: 10_000,
      riskPercent: 3,
      pair: "EURUSD",
      stopLossPips: 50,
      accountCurrency: "CHF",
      quoteToAccountRate: 1,
    }).error).toBe("risk_percent_limit");
    expect(calculateRisk({
      accountBalance: 10_000,
      riskPercent: 1,
      pair: "EURUSD",
      stopLossPips: 1,
      accountCurrency: "CHF",
      quoteToAccountRate: 1,
    }).error).toBe("lot_size_limit");
  });

  it("does not treat missing equity as zero and still rejects an invalid amount", () => {
    expect(calculateRisk({
      accountBalance: Number.NaN,
      riskPercent: 1,
      pair: "EURUSD",
      stopLossPips: 50,
      accountCurrency: "CHF",
      quoteToAccountRate: 1,
    }).error).toBe("invalid_balance");
    expect(convertLots(0.001, EURUSD_SDK_DEFAULT_SPEC).error).toBe("below_minimum");
    expect(convertLots(0.015, { ...EURUSD_SDK_DEFAULT_SPEC, incrementContracts: 1_000n }).error).toBe("unsupported_increment");
  });

  it("keeps the demo gate closed while required margin is unknown", () => {
    const decision = evaluateDemoRiskGate(gate());
    expect(decision.ok).toBe(false);
    expect(decision.orderAuthorized).toBe(false);
    expect(decision.requiredMargin).toBe("unknown");
    expect(decision.reasons).toContain("instrument_leverage_unit_undocumented");
    expect(evaluateDemoRiskGate(gate({ equity: null })).reasons).toContain("missing_equity");
    expect(evaluateDemoRiskGate(gate({
      conversion: { ...gate().conversion, rate: null },
    })).reasons).toContain("invalid_rate");
  });
});

function gate(overrides: Partial<GateInput> = {}): GateInput {
  return {
    accountType: "DEMO",
    global: false,
    connected: true,
    accountState: "OK",
    currency: "CHF",
    equity: 10_000,
    equityObservedAt: NOW,
    equityMaxAgeMs: 10_000,
    usedMargin: 0,
    nowMs: NOW,
    conversion: {
      rate: 0.9,
      from: "USD",
      to: "CHF",
      side: "ask",
      timestamp: NOW,
      nowMs: NOW,
      maxAgeMs: QUOTE_MAX_AGE_MS,
      pipPrice: 0.0001,
    },
    eurusdBid: 1.1,
    eurusdAsk: 1.1002,
    eurusdTimestamp: NOW,
    quoteMaxAgeMs: QUOTE_MAX_AGE_MS,
    stopLossPips: 1_000,
    riskPercent: 1,
    lots: 100 / (1_000 * 9),
    amountSpec: EURUSD_SDK_DEFAULT_SPEC,
    exposureKnown: true,
    instrumentLeverageUnitKnown: false,
    ...overrides,
  };
}
