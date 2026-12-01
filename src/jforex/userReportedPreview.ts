export const USER_REPORTED_MANUAL_PREVIEW = "USER_REPORTED_MANUAL_PREVIEW" as const;

/** The 2026-11-20 user report of the JForex DEMO New Order panel. It is not an API value and not an authorization input. */
export const RECORDED_USER_MARGIN_OBSERVATION = {
  classification: USER_REPORTED_MANUAL_PREVIEW,
  instrument: "EURUSD",
  displayedAmount: "1000",
  displayedAmountUnit: "displayed_units",
  accountCurrency: "CHF",
  normalRequiredMarginChf: 9,
  weekendRequiredMarginChf: 18,
  approximatePrice: 1.0983,
  approximateSpreadPips: 0.4,
  source: "user_reported_jforex_demo_ui",
  captureTimestamp: null,
  exactBid: null,
  exactAsk: null,
  exactUsdchfBid: null,
  exactUsdchfAsk: null,
  verificationStatus: "not_matched_to_a_live_quote",
  brokerConfirmed: false,
  usableForCurrentPreflight: false,
  limitations: [
    "capture_timestamp_unavailable",
    "exact_bid_ask_unavailable",
    "price_and_spread_are_approximate",
    "displayed_unit_semantics_not_verified",
    "not_a_permanent_margin_constant",
  ],
} as const;

export function userReportedPreviewBlockers(): readonly string[] {
  return [
    "user_reported_preview_not_authorization_input",
    ...RECORDED_USER_MARGIN_OBSERVATION.limitations,
  ];
}
