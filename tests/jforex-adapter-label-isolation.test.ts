import { describe, expect, it } from "vitest";
import { readAdapterBarMetadata } from "../src/jforex/demoClient.js";
import { demoPlanningDiagnostics } from "../src/jforex/execution/diagnostics.js";
import { evaluateClosedStrategies, validateClosedBarStructure, validateLiveClosedBars, type LiveCandle } from "../src/jforex/liveCandles.js";
import { evaluateSignalReadiness } from "../src/jforex/signalReadiness.js";
import { handleDashboardRequest } from "../src/web/api.js";
import { sealFixtureBars, strategyEvidence } from "./jforex-readiness-fixture.js";

const NOW = Date.UTC(2026, 10, 20, 16, 0, 0);
const HOUR = 3_600_000;
const LABEL = "DUKASCOPY_LIVE";

function candles(): LiveCandle[] {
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

describe("adapter provenance label isolation", () => {
  it("keeps an emitted or caller-supplied live label untrusted through aliases, nesting, and JSON", () => {
    const emitted = readAdapterBarMetadata({
      report: "bars",
      provenance: LABEL,
      h1Candles: "1,1.1,1.1,1.1,1.1,1",
    });
    expect(emitted.sourceLabel).toBe(LABEL);
    expect(emitted.provenance).toBeNull();

    const current = readAdapterBarMetadata({ sourceLabel: "untrusted_adapter_label" });
    expect(current.sourceLabel).toBe("untrusted_adapter_label");
    expect(current.provenance).toBeNull();

    const alias = readAdapterBarMetadata({ liveProvenance: LABEL, source: LABEL });
    expect(alias.sourceLabel).toBeNull();
    expect(alias.provenance).toBeNull();

    const nested = readAdapterBarMetadata({ metadata: { provenance: LABEL, sourceLabel: LABEL } });
    expect(nested.sourceLabel).toBeNull();

    const roundTrip = readAdapterBarMetadata(JSON.parse(JSON.stringify({
      provenance: LABEL,
      nested: { provenance: LABEL },
    })) as Record<string, unknown>);
    expect(roundTrip.sourceLabel).toBe(LABEL);
    expect(roundTrip.provenance).toBeNull();

    const stored = readAdapterBarMetadata({
      id: "stored-bar-row",
      provenance: LABEL,
      candles: candles(),
    });
    expect(stored.provenance).toBeNull();
    expect(validateLiveClosedBars(candles(), HOUR, NOW, stored.provenance).status).toBe("wrong_provenance");
    expect(validateLiveClosedBars(candles(), HOUR, NOW, stored).status).toBe("wrong_provenance");
    const asserted = LABEL as "DUKASCOPY_LIVE";
    expect(validateLiveClosedBars(candles(), HOUR, NOW, asserted).status).toBe("wrong_provenance");
  });

  it("does not let the label make historical, fixture, or mock candles eligible", () => {
    const evidence = strategyEvidence(NOW);
    const structure = validateClosedBarStructure(evidence.hourlyBars, HOUR, NOW);
    expect(structure.status).toBe("valid");
    expect(validateLiveClosedBars(evidence.hourlyBars, HOUR, NOW, LABEL).status).toBe("wrong_provenance");

    for (const lineage of ["historical_file", "fixture", "mock"] as const) {
      const dataset = sealFixtureBars(evidence.hourlyBars, evidence.fourHourBars, NOW, lineage);
      const labeled = { ...dataset, sourceLabel: LABEL, provenance: LABEL };
      expect(labeled.provenance).toBe(LABEL);
      expect(dataset.classification).not.toBe(LABEL);
      const readiness = evaluateSignalReadiness({
        ...evidence,
        dataset,
        nowMs: NOW,
        formingBarIncluded: false,
        geminiRecommended: null,
        preflightRequested: false,
        seenSignalIds: [],
        accountFingerprint: null,
        quoteTimestampMs: null,
        quoteFresh: null,
        bookKnown: null,
        bookObservedAtMs: null,
        previewCapture: null,
        previewPlan: null,
        userDecisionsComplete: false,
        riskPercent: null,
        positionLots: null,
        projectedUtilizationPercent: null,
        marginClaimedBrokerConfirmed: false,
        quoteSessionId: null,
        bookSessionId: null,
      });
      expect(readiness.state).toBe("STANDBY_NO_VALID_SIGNAL");
      expect(readiness.reasonCodes).toContain("wrong_provenance");
      expect(readiness.orderAuthorized).toBe(false);
      expect(readiness.executionAvailable).toBe(false);
      expect(readiness.authorizationIssued).toBe(false);
      expect(readiness.liveTradingEnabled).toBe(false);
      expect(readiness.emergencyHalt).toBe("fail_closed");
    }

    const strategy = evaluateClosedStrategies({
      hourly: evidence.hourlyBars,
      fourHour: evidence.fourHourBars,
      nowMs: NOW,
      provenance: LABEL,
    });
    expect(strategy.verdict).toBe("INSUFFICIENT DATA");
    expect(strategy.hourlyStatus).toBe("wrong_provenance");
  });

  it("keeps dashboard planning closed when a response carries the label", async () => {
    const diagnostics = demoPlanningDiagnostics(NOW);
    expect(diagnostics.signalReadiness.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(diagnostics.signalReadiness.reasonCodes).toContain("candles_not_supplied");
    expect(JSON.stringify(diagnostics)).not.toContain(LABEL);
    expect(diagnostics.executionAvailable).toBe(false);
    expect(diagnostics.liveTradingEnabled).toBe(false);
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/demo-planning",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: NOW,
      token: null,
    });
    expect(response.status).toBe(200);
    expect(response.body).not.toContain(LABEL);
    const body = JSON.parse(response.body) as { signalReadiness: { state: string }; ordersEnabled: boolean };
    expect(body.signalReadiness.state).toBe("STANDBY_NO_VALID_SIGNAL");
    expect(body.ordersEnabled).toBe(false);
  });
});
