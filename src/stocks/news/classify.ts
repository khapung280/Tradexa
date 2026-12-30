import type { NewsClassification, NewsEventCategory } from "./types.js";

const BULLISH = [
  /\bupgrade[sd]?\b/i,
  /\boutperform\b/i,
  /\braise[sd]? (guidance|outlook|forecast)\b/i,
  /\bbeat[s]?\b/i,
  /\brecord (deliveries|revenue|profit)\b/i,
  /\bbuyback\b|\brepurchase\b/i,
  /\bapproval\b|\bapproves\b/i,
];

const BEARISH = [
  /\bdowngrade[sd]?\b/i,
  /\bunderperform\b/i,
  /\bcut[s]? (guidance|outlook|forecast)\b/i,
  /\bmiss(es|ed)?\b/i,
  /\blawsuit\b|\bsued\b|\binvestigation\b|\bprobe\b/i,
  /\brecall\b/i,
  /\bhalt(?:s|ed)?\b/i,
  /\bbankrupt/i,
  /\bdelist/i,
  /\bimpairment\b/i,
];

export function classifyNews(input: {
  headline: string;
  summary: string | null;
  category: NewsEventCategory;
}): { classification: NewsClassification; reason: string } {
  const text = `${input.headline} ${input.summary ?? ""}`.trim();
  if (text === "") {
    return { classification: "UNCLEAR", reason: "The item has no headline text to classify." };
  }
  const bullishHits = BULLISH.filter((pattern) => pattern.test(text)).map((pattern) => pattern.source);
  const bearishHits = BEARISH.filter((pattern) => pattern.test(text)).map((pattern) => pattern.source);
  if (bullishHits.length > 0 && bearishHits.length > 0) {
    return {
      classification: "UNCLEAR",
      reason: "The headline contains both supportive and adverse wording, so the classification stays unclear. This is not a trading signal.",
    };
  }
  if (bullishHits.length > 0) {
    return {
      classification: "BULLISH",
      reason: `Supportive wording matched: ${bullishHits.join(", ")}. This classification is not a trading signal.`,
    };
  }
  if (bearishHits.length > 0) {
    return {
      classification: "BEARISH",
      reason: `Adverse wording matched: ${bearishHits.join(", ")}. This classification is not a trading signal.`,
    };
  }
  if (input.category === "earnings_calendar") {
    return {
      classification: "NEUTRAL",
      reason: "An earnings-calendar item records a scheduled event and does not state a result. This is not a trading signal.",
    };
  }
  if (input.category === "sec_filing" || input.category === "investor_relations" || input.category === "earnings") {
    return {
      classification: "NEUTRAL",
      reason: "The item is an official disclosure without clearly supportive or adverse wording. This is not a trading signal.",
    };
  }
  return {
    classification: "UNCLEAR",
    reason: "The headline has no clear supportive or adverse wording. This is not a trading signal.",
  };
}

export function categorizeHeadline(headline: string, fallback: NewsEventCategory): NewsEventCategory {
  if (/\bearnings\b|\bfinancial results\b|\bEPS\b/i.test(headline)) {
    return "earnings";
  }
  if (/\bearnings date\b|\bto report\b|\bwill report\b|\bconference call\b/i.test(headline)) {
    return "earnings_calendar";
  }
  return fallback;
}
