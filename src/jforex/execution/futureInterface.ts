/**
 * Documented requirements for a later Dukascopy execution stage.
 * This module does not call the adapter and does not submit an order.
 * The statements below come from the API 2.13.99 notes already recorded in
 * docs/phase-10/architecture-plan.md. Server-side stop and target behavior
 * on this DEMO account has not been tested.
 */
export const FUTURE_JFOREX_EXECUTION = {
  adapter: "read_only",
  submitImplemented: false,
  liveTrading: false,
  shortSubmitOverload: "rejected_because_documented_default_slippage_is_5_pips",
  nanSlippage: "rejected",
  negativeSlippage: "rejected",
  missingSlippage: "rejected",
  requiredOverload: "price_and_explicit_non_negative_slippage_pips",
  createdStateIsAcceptance: false,
  acknowledgementMessage: "ORDER_SUBMIT_OK",
  rejectionMessage: "ORDER_SUBMIT_REJECTED",
  fillMessage: "ORDER_FILL_OK",
  fullFillReason: "ORDER_FULLY_FILLED",
  openPriceAvailableBeforeFill: false,
  partialFillApiState: "FILLED",
  partialFillTradexaState: "PARTIALLY_FILLED",
  nonGlobalAccountCanAttachStopAndTarget: true,
  observedAccountIsGlobal: false,
  serverSideProtectionTested: false,
  globalAccountClientSideProtectionAccepted: false,
  recoveryLookups: ["getOrder by label", "getOrders", "order history"],
  automaticResubmitAfterTimeout: false,
  labelPattern: "^[A-Za-z0-9_]{1,256}$",
  amountUnit: "millions_of_base_currency",
  getterIncrementUnit: "UNKNOWN",
} as const;

export function explicitSlippageAccepted(slippagePips: number): boolean {
  return Number.isFinite(slippagePips) && slippagePips >= 0;
}
