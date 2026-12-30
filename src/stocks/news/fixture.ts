import { classifyNews } from "./classify.js";
import type { NewsEventCategory, StockNewsItem } from "./types.js";

export function fixtureNewsItem(input: {
  source: string;
  sourceItemId: string;
  headline: string;
  publishedAtUtc: string | null;
  retrievedAtUtc: string;
  url: string;
  category: NewsEventCategory;
  summary?: string | null;
}): StockNewsItem {
  const classified = classifyNews({
    headline: input.headline,
    summary: input.summary ?? null,
    category: input.category,
  });
  return {
    source: input.source,
    sourceItemId: input.sourceItemId,
    headline: input.headline,
    publishedAtUtc: input.publishedAtUtc,
    retrievedAtUtc: input.retrievedAtUtc,
    url: input.url,
    symbol: "TSLA",
    category: input.category,
    classification: classified.classification,
    classificationReason: classified.reason,
    summary: input.summary ?? null,
  };
}
