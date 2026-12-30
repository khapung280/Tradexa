export type StockDataOrigin =
  | "real_broker_paper"
  | "real_market_data"
  | "historical_research"
  | "fixture"
  | "simulated_proposal"
  | "unavailable";

export type StockDashboardSafety = {
  readonly paperMode: "PAPER_MODE";
  readonly stockExecution: "STOCK_EXECUTION_DISABLED";
  readonly orderSubmission: "NO_ORDER_SUBMISSION";
  readonly dataFeed: "IEX_DATA_FEED";
  readonly quoteStale: boolean;
  readonly historicalValidation: "INSUFFICIENT_DATA" | "AVAILABLE";
  readonly ordersEnabled: false;
  readonly orderAuthorized: false;
  readonly executionAvailable: false;
  readonly stockExecutionEnabled: false;
  readonly submissionEnabled: false;
};

export type StockDashboardError = {
  readonly error: string;
  readonly code: string;
  readonly ordersEnabled: false;
  readonly orderAuthorized: false;
  readonly stockExecutionEnabled: false;
};
