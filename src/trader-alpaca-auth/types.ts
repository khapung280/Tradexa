import type { MarketDataCredentialSource } from "../stocks/config/alpaca.js";
import type { TraderScannerScan } from "../trader-scanner/types.js";

export type AlpacaAuthHttpRequest = {
  readonly method: "GET";
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
};

export type AlpacaAuthHttpResponse = {
  readonly status: number;
  readonly body: string;
};

export type AlpacaAuthHttpTransport = (request: AlpacaAuthHttpRequest) => Promise<AlpacaAuthHttpResponse>;

export type AlpacaAuthDiagnostic = {
  readonly credentialSource: MarketDataCredentialSource | null;
  readonly provider: "alpaca_iex";
  readonly feed: "iex";
  readonly symbol: string;
  readonly timeframe: "1Day";
  readonly httpStatus: number | null;
  readonly candleCount: number;
  readonly errorCode: string | null;
  readonly ok: boolean;
  readonly detail: string;
};

export type AlpacaAuthSymbolCoverage = {
  readonly symbol: string;
  readonly ok: boolean;
  readonly candleCount: number;
  readonly errorCode: string | null;
};

export type AlpacaAuthReport = {
  readonly diagnostic: AlpacaAuthDiagnostic;
  readonly scan: TraderScannerScan | null;
  readonly symbols: readonly AlpacaAuthSymbolCoverage[];
  readonly scanStatus: TraderScannerScan["scanStatus"] | null;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly submissionEnabled: false;
};
