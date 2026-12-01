import { describe, expect, it } from "vitest";
import { sealObservedDataset, verifyCandleDataset } from "../src/jforex/candleProvenance.js";
import {
  evaluateClosedStrategies,
  validateClosedBarStructure,
  validateLiveClosedBars,
  type LiveCandle,
} from "../src/jforex/liveCandles.js";
import { sealFixtureBars, strategyEvidence } from "./jforex-readiness-fixture.js";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 20, 16, 0, 0);

function series(): LiveCandle[] {
  return Array.from({ length: 210 }, (_, index) => {
    const price = 1.1 + index * 0.00001;
    return {
      timeMs: NOW - (220 - index) * HOUR,
      open: price,
      high: price + 0.0002,
      low: price - 0.0002,
      close: price,
      volume: 1,
    };
  });
}

describe("live provenance validator", () => {
  it("rejects every caller-controlled live label, including objects and type assertions", () => {
    const candles = series();
    expect(validateClosedBarStructure(candles, HOUR, NOW).status).toBe("valid");
    const labels = [
      "DUKASCOPY_LIVE",
      "DUKASCOPY_HISTORICAL",
      "MOCK",
      "BACKTEST",
      "FIXTURE",
      "UNKNOWN",
      undefined,
    ];
    for (const label of labels) {
      expect(validateLiveClosedBars(candles, HOUR, NOW, label).status).toBe("wrong_provenance");
      expect(validateLiveClosedBars(candles, HOUR, NOW, label).candles).toEqual([]);
    }
    expect(validateLiveClosedBars(candles, HOUR, NOW, { provenance: "DUKASCOPY_LIVE" }).status).toBe("wrong_provenance");
    const asserted = "DUKASCOPY_LIVE" as "DUKASCOPY_LIVE";
    expect(validateLiveClosedBars(candles, HOUR, NOW, asserted).status).toBe("wrong_provenance");
    const imitated = { classification: "DUKASCOPY_LIVE", source: "DUKASCOPY_LIVE" } as unknown as "DUKASCOPY_LIVE";
    expect(validateLiveClosedBars(candles, HOUR, NOW, imitated).status).toBe("wrong_provenance");
  });

  it("does not let a labeled historical, fixture, mock, or backtest series become live", () => {
    const evidence = strategyEvidence(NOW);
    for (const lineage of ["historical_file", "fixture", "mock", "backtest"] as const) {
      const dataset = sealFixtureBars(evidence.hourlyBars, evidence.fourHourBars, NOW, lineage);
      const labeled = { ...dataset, classification: "DUKASCOPY_LIVE" as const };
      expect(verifyCandleDataset(labeled)).toBeNull();
      expect(validateLiveClosedBars(evidence.hourlyBars, HOUR, NOW, "DUKASCOPY_LIVE").status).toBe("wrong_provenance");
    }
    const evaluated = evaluateClosedStrategies({
      hourly: evidence.hourlyBars,
      fourHour: evidence.fourHourBars,
      nowMs: NOW,
      provenance: "DUKASCOPY_LIVE",
    });
    expect(evaluated.verdict).toBe("INSUFFICIENT DATA");
    expect(evaluated.hourlyStatus).toBe("wrong_provenance");
    expect(evaluated.fourHourStatus).toBe("wrong_provenance");
  });

  it("keeps sealed content, instrument, and timeframe bound, and does not mint live provenance", () => {
    const evidence = strategyEvidence(NOW);
    const sealed = evidence.dataset;
    expect(sealed?.classification).toBe("FIXTURE");
    expect(verifyCandleDataset(sealed)?.contentDigest).toBe(sealed?.contentDigest);
    const changed = evidence.hourlyBars.map((candle, index) => index === 0 ? { ...candle, close: candle.close + 0.05 } : candle);
    expect(verifyCandleDataset({ ...sealed!, hourly: changed })).toBeNull();
    expect(verifyCandleDataset({ ...sealed!, instrument: "GBPUSD" })).toBeNull();
    expect(verifyCandleDataset({ ...sealed!, hourlyTimeframe: "M15" })).toBeNull();
    expect(verifyCandleDataset({ ...sealed!, fourHourTimeframe: "D1" })).toBeNull();
    expect(sealObservedDataset({
      lineage: "DUKASCOPY_LIVE" as "fixture",
      instrument: "EURUSD",
      hourly: evidence.hourlyBars,
      fourHour: evidence.fourHourBars,
      ingestedAtMs: NOW,
      ingestionRunId: null,
    })).toBeNull();
    expect(validateLiveClosedBars(evidence.hourlyBars, HOUR, NOW, sealed).status).toBe("wrong_provenance");
  });
});
