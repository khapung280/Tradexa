import { describe, expect, it } from "vitest";
import { DEFAULT_LIVE_MAX_AGE_MS } from "../src/decision/freshness.js";
import { evaluateClosedStrategies, validateClosedBarStructure, validateLiveClosedBars, type LiveCandle } from "../src/jforex/liveCandles.js";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 20, 12, 0, 0);

function series(start: number, count: number, step: number): LiveCandle[] {
  return Array.from({ length: count }, (_, index) => {
    const price = 1.1 + index * 0.00001;
    return {
      timeMs: start + index * step,
      open: price,
      high: price + 0.0002,
      low: price - 0.0002,
      close: price,
      volume: 1,
    };
  });
}

describe("live closed candles", () => {
  it("accepts completed bars and rejects a forming bar", () => {
    const candles = series(NOW - 220 * HOUR, 210, HOUR);
    const closed = validateClosedBarStructure(candles, HOUR, NOW);
    expect(closed.status).toBe("valid");
    expect(validateLiveClosedBars(candles, HOUR, NOW, "DUKASCOPY_LIVE").status).toBe("wrong_provenance");
    const forming = [...candles, { ...candles[0]!, timeMs: NOW }];
    expect(validateClosedBarStructure(forming, HOUR, NOW).status).toBe("forming_bar");
  });

  it("rejects stale, missing, gapped, duplicate, and out-of-order bars", () => {
    const old = series(NOW - DEFAULT_LIVE_MAX_AGE_MS - 300 * HOUR, 210, HOUR);
    expect(validateClosedBarStructure(old, HOUR, NOW).status).toBe("stale");
    expect(validateClosedBarStructure([], HOUR, NOW).status).toBe("missing_bars");
    const gapped = series(NOW - 220 * HOUR, 210, HOUR);
    gapped.splice(40, 1);
    expect(validateClosedBarStructure(gapped, HOUR, NOW).status).toBe("excessive_gap");
    const duplicate = series(NOW - 220 * HOUR, 210, HOUR);
    duplicate.splice(20, 0, duplicate[20]!);
    expect(validateClosedBarStructure(duplicate, HOUR, NOW).status).toBe("duplicate");
    const reversed = series(NOW - 220 * HOUR, 210, HOUR).reverse();
    expect(validateClosedBarStructure(reversed, HOUR, NOW).status).toBe("out_of_order");
    expect(validateLiveClosedBars(series(NOW - 220 * HOUR, 210, HOUR), HOUR, NOW, "DUKASCOPY_HISTORICAL").status).toBe("wrong_provenance");
    const placeholder = series(NOW - 220 * HOUR, 210, HOUR);
    placeholder[30] = { ...placeholder[30]!, open: placeholder[30]!.close, high: placeholder[30]!.close, low: placeholder[30]!.close, volume: 0 };
    expect(validateClosedBarStructure(placeholder, HOUR, NOW).status).toBe("excessive_gap");
  });

  it("does not turn a historical file or a lone trend state into a live order", () => {
    const hourly = series(NOW - 260 * HOUR, 250, HOUR);
    const fourHour = series(NOW - 260 * 4 * HOUR, 250, 4 * HOUR);
    const live = evaluateClosedStrategies({ hourly, fourHour, nowMs: NOW, provenance: "DUKASCOPY_LIVE" });
    expect(live.verdict).toBe("INSUFFICIENT DATA");
    expect(live.hourlyStatus).toBe("wrong_provenance");
    const historical = evaluateClosedStrategies({ hourly, fourHour, nowMs: NOW, provenance: "DUKASCOPY_HISTORICAL" });
    expect(historical.verdict).toBe("INSUFFICIENT DATA");
    expect(historical.hourlyStatus).toBe("wrong_provenance");
  });
});
