export type NewsClassification = "BULLISH" | "BEARISH" | "NEUTRAL" | "UNCLEAR";

export type NewsEventCategory =
  | "investor_relations"
  | "sec_filing"
  | "earnings"
  | "earnings_calendar"
  | "headline";

export type StockNewsItem = {
  readonly source: string;
  readonly sourceItemId: string;
  readonly headline: string;
  readonly publishedAtUtc: string | null;
  readonly retrievedAtUtc: string;
  readonly url: string;
  readonly symbol: "TSLA";
  readonly category: NewsEventCategory;
  readonly classification: NewsClassification;
  readonly classificationReason: string;
  readonly summary: string | null;
};

export type NewsCollectResult = {
  readonly items: readonly StockNewsItem[];
  readonly notes: readonly string[];
};

export type NewsHttpRequest = {
  readonly method: "GET";
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
};

export type NewsHttpResponse = {
  readonly status: number;
  readonly body: string;
};

export type NewsHttpTransport = (request: NewsHttpRequest) => Promise<NewsHttpResponse>;
