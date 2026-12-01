import { EXECUTION_BLOCKERS, MOCK_INFRASTRUCTURE } from "../firstOrderReadiness.js";
import { LAST_READ_ONLY_DEMO_OBSERVATION, lastObservationFreshness } from "../lastReadOnlyObservation.js";
import { assessManualPreview, recordedUserMarginCapture } from "../manualPreviewCapture.js";
import { ABSENT_USER_DECISION_REASONS, USER_DECISION_MESSAGES } from "../preflight.js";
import { evaluateSignalReadiness, type SignalReadinessResult } from "../signalReadiness.js";
import { RECORDED_USER_MARGIN_OBSERVATION } from "../userReportedPreview.js";

export const DEMO_PLANNING_LABELS = [
  "SHADOW MODE",
  "DEMO PLANNING",
  "MOCK EXECUTION",
  "LIVE MODE NOT AVAILABLE",
] as const;

const RECORDED_PREVIEW = recordedUserMarginCapture();

export type DemoPlanningDiagnostics = {
  labels: typeof DEMO_PLANNING_LABELS;
  ordersEnabled: false;
  liveModeAvailable: false;
  orderSubmissionAvailable: false;
  connectionStatus: "last_session_stopped";
  verifiedAccountType: "DEMO";
  accountCurrency: "CHF";
  accountVerificationStatus: string;
  equityFreshness: string;
  eurusdQuote: string;
  eurusdQuoteFreshness: string;
  usdchfConversion: string;
  usdchfQuoteFreshness: string;
  riskBudget: "unavailable";
  positionSize: "unavailable";
  estimatedMargin: "unavailable";
  weekendMargin: "unavailable";
  projectedUtilization: "unavailable";
  failedGateReasons: string[];
  orderLifecycle: "MOCK_ONLY_NO_ORDER";
  mockInfrastructure: typeof MOCK_INFRASTRUCTURE;
  phase9: "shadow_wait";
  preflightStatus: "not_loaded";
  manualPreviewStatus: "user_reported_not_usable";
  userReportedPreview: typeof RECORDED_USER_MARGIN_OBSERVATION;
  strictPreviewSatisfied: false;
  previewBlockers: string[];
  strategyStatus: "NO VALID SIGNAL";
  executionStatus: "NOT_AUTHORIZED";
  authorizationReadiness: "not_issued";
  executionAvailable: false;
  liveTradingEnabled: false;
  manualDemoExecutionEnabled: false;
  executionEndpointExposed: false;
  emergencyHalt: "not_loaded";
  userTradingInputs: "missing";
  accountIdentityStatus: "ACCOUNT_ID_UNAVAILABLE" | "available";
  accountIdentityDisplayed: false;
  userDecisionMessages: typeof USER_DECISION_MESSAGES;
  signalReadiness: SignalReadinessResult;
  lastReadOnlyObservation: typeof LAST_READ_ONLY_DEMO_OBSERVATION;
  readiness: {
    engineering: { status: "PASS"; blockers: string[] };
    broker: { status: "BLOCKED"; blockers: string[] };
    userDecisions: { status: "MISSING"; blockers: readonly string[] };
    market: { status: "NO VALID SIGNAL"; blockers: ["no_valid_signal"] };
  };
};

/** Read-only labels for the dashboard. This does not open a broker session or a database. */
export function demoPlanningDiagnostics(nowMs = Date.now()): DemoPlanningDiagnostics {
  const freshness = lastObservationFreshness(nowMs);
  const observation = LAST_READ_ONLY_DEMO_OBSERVATION;
  const preview = assessManualPreview(RECORDED_PREVIEW, {
    instrument: "EURUSD",
    accountIdentity: null,
    accountType: "DEMO",
    accountCurrency: "CHF",
    displayedAmount: "1000",
    amountUnit: "base_units",
    marginScenario: "weekend",
    eurusdBid: observation.eurusdBid,
    eurusdAsk: observation.eurusdAsk,
    usdchfBid: observation.usdchfBid,
    usdchfAsk: observation.usdchfAsk,
    nowMs,
    planPreviewIdentity: null,
  });
  const accountIdStatus = observation.accountIdStatus as "available" | "ACCOUNT_ID_UNAVAILABLE";
  const brokerBlockers = [
    "stored_snapshot_not_an_authorization_quote",
    `account_snapshot_${freshness.account}`,
    `eurusd_quote_${freshness.eurusd}`,
    `usdchf_quote_${freshness.usdchf}`,
    accountIdStatus === "ACCOUNT_ID_UNAVAILABLE"
      ? "ACCOUNT_ID_UNAVAILABLE"
      : "account_fingerprint_not_loaded_for_preflight",
    "api_required_margin_unavailable",
    ...preview.blockers,
  ];
  const signalReadiness = evaluateSignalReadiness({
    hourlyStatus: "valid",
    fourHourStatus: "valid",
    decisions: observation.strategyDecisions,
    hourlyCloseMs: Date.parse(observation.hourlyClose),
    fourHourCloseMs: Date.parse(observation.fourHourClose),
    nowMs,
    dataset: null,
    formingBarIncluded: false,
    geminiRecommended: null,
    preflightRequested: false,
    seenSignalIds: [],
    accountFingerprint: null,
    quoteTimestampMs: observation.eurusdBrokerTimestampMs,
    quoteFresh: freshness.eurusd === "fresh",
    bookKnown: false,
    bookObservedAtMs: observation.accountObservedAtMs,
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
  return {
    labels: DEMO_PLANNING_LABELS,
    ordersEnabled: false,
    liveModeAvailable: false,
    orderSubmissionAvailable: false,
    connectionStatus: "last_session_stopped",
    verifiedAccountType: "DEMO",
    accountCurrency: "CHF",
    accountVerificationStatus: freshness.account === "fresh"
      ? "demo_chf_ok_non_global_fresh_snapshot"
      : "demo_chf_ok_non_global_not_current",
    equityFreshness: `CHF ${observation.equityChf} at ${observation.accountObservedAt} (${freshness.account})`,
    eurusdQuote: `${observation.eurusdBid} / ${observation.eurusdAsk} at ${observation.eurusdBrokerTimestamp}`,
    eurusdQuoteFreshness: freshness.eurusd,
    usdchfConversion: `${observation.usdchfBid} / ${observation.usdchfAsk} at ${observation.usdchfBrokerTimestamp}`,
    usdchfQuoteFreshness: freshness.usdchf,
    riskBudget: "unavailable",
    positionSize: "unavailable",
    estimatedMargin: "unavailable",
    weekendMargin: "unavailable",
    projectedUtilization: "unavailable",
    failedGateReasons: ["no_current_authorization_snapshot", ...EXECUTION_BLOCKERS],
    orderLifecycle: "MOCK_ONLY_NO_ORDER",
    mockInfrastructure: MOCK_INFRASTRUCTURE,
    phase9: "shadow_wait",
    preflightStatus: "not_loaded",
    manualPreviewStatus: "user_reported_not_usable",
    userReportedPreview: RECORDED_USER_MARGIN_OBSERVATION,
    strictPreviewSatisfied: false,
    previewBlockers: preview.blockers,
    strategyStatus: "NO VALID SIGNAL",
    executionStatus: "NOT_AUTHORIZED",
    authorizationReadiness: "not_issued",
    executionAvailable: false,
    liveTradingEnabled: false,
    manualDemoExecutionEnabled: false,
    executionEndpointExposed: false,
    emergencyHalt: "not_loaded",
    userTradingInputs: "missing",
    accountIdentityStatus: accountIdStatus,
    accountIdentityDisplayed: false,
    userDecisionMessages: USER_DECISION_MESSAGES,
    signalReadiness,
    lastReadOnlyObservation: observation,
    readiness: {
      engineering: { status: "PASS", blockers: [] },
      broker: { status: "BLOCKED", blockers: brokerBlockers },
      userDecisions: { status: "MISSING", blockers: ABSENT_USER_DECISION_REASONS },
      market: { status: "NO VALID SIGNAL", blockers: ["no_valid_signal"] },
    },
  };
}
