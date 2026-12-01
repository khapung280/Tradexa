import type { OrderState } from "./states.js";

export const MOCK_SCENARIOS = [
  "accepted",
  "rejected",
  "acknowledged",
  "opened",
  "partial_fill",
  "full_fill",
  "delayed",
  "timeout",
  "duplicate_event",
  "disconnect",
  "cancel",
  "close",
  "protection_rejected",
] as const;

export type MockScenario = (typeof MOCK_SCENARIOS)[number];

export type MockStep = {
  source: "MOCK";
  dukascopyExecution: false;
  eventKey: string;
  eventType: string;
  nextState: OrderState;
  apiState: string;
  filledUnits: string | null;
  fillPrice: number | null;
};

export type MockPlan =
  | { ok: true; source: "MOCK"; dukascopyExecution: false; resubmit: false; steps: MockStep[] }
  | { ok: false; source: "MOCK"; dukascopyExecution: false; resubmit: false; reason: string };

/** Deterministic broker stand-in. A result from this function is not a Dukascopy fill. */
export function planMockScenario(scenario: MockScenario, input: { units: string; fillPrice: number | null; eventSalt: string }): MockPlan {
  const salt = input.eventSalt;
  const needsFill = scenario === "partial_fill" || scenario === "full_fill" || scenario === "duplicate_event" || scenario === "close";
  if (needsFill && (input.fillPrice === null || !Number.isFinite(input.fillPrice) || input.fillPrice <= 0)) {
    return { ok: false, source: "MOCK", dukascopyExecution: false, resubmit: false, reason: "fill_price_required" };
  }
  const price = input.fillPrice;
  const step = (name: string, nextState: OrderState, apiState: string, filledUnits: string | null, fillPrice: number | null, key = name): MockStep => ({
    source: "MOCK",
    dukascopyExecution: false,
    eventKey: `${salt}:${key}`,
    eventType: name,
    nextState,
    apiState,
    filledUnits,
    fillPrice,
  });
  if (scenario === "delayed") {
    return { ok: true, source: "MOCK", dukascopyExecution: false, resubmit: false, steps: [] };
  }
  if (scenario === "timeout" || scenario === "disconnect") {
    return { ok: true, source: "MOCK", dukascopyExecution: false, resubmit: false, steps: [step(scenario, "SUBMISSION_UNKNOWN", "UNKNOWN", null, null)] };
  }
  if (scenario === "rejected" || scenario === "protection_rejected") {
    return { ok: true, source: "MOCK", dukascopyExecution: false, resubmit: false, steps: [step(scenario, "REJECTED", "REJECTED", null, null)] };
  }
  const accepted = step("acknowledged", "ACKNOWLEDGED", "CREATED", null, null);
  if (scenario === "accepted" || scenario === "acknowledged") {
    return { ok: true, source: "MOCK", dukascopyExecution: false, resubmit: false, steps: [accepted] };
  }
  const opened = step("opened", "OPENED", "OPENED", null, null);
  if (scenario === "opened") {
    return { ok: true, source: "MOCK", dukascopyExecution: false, resubmit: false, steps: [accepted, opened] };
  }
  if (scenario === "cancel") {
    return {
      ok: true,
      source: "MOCK",
      dukascopyExecution: false,
      resubmit: false,
      steps: [accepted, opened, step("cancel_pending", "CANCEL_PENDING", "OPENED", null, null), step("cancelled", "CANCELLED", "CANCELED", null, null)],
    };
  }
  if (scenario === "partial_fill") {
    const units = BigInt(input.units);
    if (units % 2n !== 0n) {
      return { ok: false, source: "MOCK", dukascopyExecution: false, resubmit: false, reason: "partial_units_not_even" };
    }
    const filled = (units / 2n).toString();
    return {
      ok: true,
      source: "MOCK",
      dukascopyExecution: false,
      resubmit: false,
      steps: [accepted, opened, step("partial_fill", "PARTIALLY_FILLED", "FILLED", filled, price)],
    };
  }
  const filled = step("full_fill", "FILLED", "FILLED", input.units, price, "full_fill");
  if (scenario === "full_fill") {
    return { ok: true, source: "MOCK", dukascopyExecution: false, resubmit: false, steps: [accepted, opened, filled] };
  }
  if (scenario === "duplicate_event") {
    return { ok: true, source: "MOCK", dukascopyExecution: false, resubmit: false, steps: [accepted, opened, filled, { ...filled }] };
  }
  return {
    ok: true,
    source: "MOCK",
    dukascopyExecution: false,
    resubmit: false,
    steps: [
      accepted,
      opened,
      filled,
      step("close_pending", "CLOSE_PENDING", "FILLED", input.units, price),
      step("closed", "CLOSED", "CLOSED", input.units, price),
    ],
  };
}
