export const STOCK_BROKER_METHODOLOGY_VERSION = "tradexa-stock-alpaca-paper-v1";
export const STOCK_PAPER_ORDER_SUBMISSION_ENABLED = false;
export const STOCK_BROKER_EXECUTION_ENABLED = false;
export const ALPACA_PAPER_REQUEST_TIMEOUT_MS = 10_000;

export type AlpacaPaperBrokerConfig =
  | {
      readonly ok: true;
      readonly paperOrigin: "https://paper-api.alpaca.markets";
      readonly keyId: string;
      readonly secretKey: string;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "PAPER_BROKER_NOT_CONFIGURED"
        | "live_endpoint_rejected"
        | "paper_origin_rejected"
        | "live_trading_rejected"
        | "invalid_credentials";
    };

export type AlpacaPaperHttpRequest = {
  readonly method: "GET";
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
};

export type AlpacaPaperHttpResponse = {
  readonly status: number;
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
};

export type AlpacaPaperHttpTransport = (request: AlpacaPaperHttpRequest) => Promise<AlpacaPaperHttpResponse>;

export type AlpacaBrokerErrorCode =
  | "PAPER_BROKER_NOT_CONFIGURED"
  | "endpoint_rejected"
  | "timeout"
  | "rate_limited"
  | "auth_rejected"
  | "invalid_credentials"
  | "provider_error"
  | "invalid_json"
  | "invalid_payload"
  | "transport_failed"
  | "submission_disabled";

export type AlpacaBrokerResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: AlpacaBrokerErrorCode; readonly detail: string };

export type AlpacaPaperAccount = {
  readonly accountId: string;
  readonly status: string;
  readonly currency: string;
  readonly cash: number;
  readonly buyingPower: number;
  readonly equity: number;
  readonly lastEquity: number;
  readonly tradingBlocked: boolean;
  readonly accountBlocked: boolean;
  readonly retrievedAtUtc: string;
};

export type AlpacaPaperPosition = {
  readonly symbol: string;
  readonly shares: number;
  readonly marketValue: number;
  readonly unrealizedPnl: number | null;
  readonly currentPrice: number | null;
};

export type AlpacaPaperOrder = {
  readonly orderId: string;
  readonly clientOrderId: string | null;
  readonly symbol: string;
  readonly side: "buy" | "sell";
  readonly type: string;
  readonly status: string;
  readonly qty: number | null;
  readonly filledQty: number | null;
  readonly filledAvgPrice: number | null;
  readonly limitPrice: number | null;
  readonly submittedAtUtc: string | null;
  readonly filledAtUtc: string | null;
};

export type AlpacaPaperAsset = {
  readonly symbol: string;
  readonly status: string;
  readonly tradable: boolean;
  readonly assetClass: string;
  readonly exchange: string;
};

export type StockOrderProposal = {
  readonly proposalId: string;
  readonly planId: string;
  readonly sizeProposalId: string;
  readonly symbol: "TSLA";
  readonly side: "BUY";
  readonly quantity: number;
  readonly orderType: "limit";
  readonly limitPrice: number;
  readonly stopLoss: number;
  readonly takeProfit: number;
  readonly estimatedMaximumLoss: number;
  readonly createdAtUtc: string;
  readonly fingerprint: string;
  readonly orderAuthorized: false;
  readonly executableOrder: false;
  readonly submissionEnabled: false;
};

export type StockApprovalState = "pending" | "approved" | "expired" | "invalidated" | "consumed";

export type StockHumanApprovalRecord = {
  readonly approvalId: string;
  readonly proposalId: string;
  readonly symbol: "TSLA";
  readonly side: "BUY";
  readonly quantity: number;
  readonly orderType: "limit";
  readonly limitPrice: number;
  readonly stopLoss: number;
  readonly takeProfit: number;
  readonly estimatedMaximumLoss: number;
  readonly riskDecisionId: string;
  readonly proposalCreatedAtUtc: string;
  readonly expiresAtUtc: string;
  readonly fingerprint: string;
  readonly state: StockApprovalState;
  readonly humanApproved: boolean;
  readonly approvedAtUtc: string | null;
  readonly orderAuthorized: false;
  readonly executableOrder: false;
};

export type StockPaperPipelineStatus =
  | "READY_FOR_HUMAN_APPROVAL"
  | "PAPER_BROKER_NOT_CONFIGURED"
  | "BLOCKED_DATA"
  | "BLOCKED_ACCOUNT"
  | "BLOCKED_RISK"
  | "BLOCKED_CONFIGURATION";

export type StockPaperPipelineResult = {
  readonly status: StockPaperPipelineStatus;
  readonly proposal: StockOrderProposal | null;
  readonly riskDecisionId: string | null;
  readonly riskStatus: string | null;
  readonly approval: StockHumanApprovalRecord | null;
  readonly explanation: string;
  readonly orderAuthorized: false;
  readonly executableOrder: false;
  readonly submissionEnabled: false;
  readonly stockExecutionEnabled: false;
};

export type StockSubmissionResult = {
  readonly status: "SUBMISSION_DISABLED";
  readonly submitted: false;
  readonly networkCalled: false;
  readonly explanation: string;
  readonly orderAuthorized: false;
  readonly executableOrder: false;
};
