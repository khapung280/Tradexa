import { parseUtcTimestamp } from "../data/time.js";
import { categorizeHeadline, classifyNews } from "./classify.js";
import type { NewsEventCategory, StockNewsItem } from "./types.js";

export const TSLA_CIK = "0001318605";
export const TESLA_IR_FEED_URL = "https://ir.tesla.com/rss/news-releases.xml";
export const TESLA_BUSINESSWIRE_FEED_URL = "https://feed.businesswire.com/rss/home/company/Tesla%2C+Inc./e6Uq0QhVpYxJuczyKOo2Rw==";
export const SEC_TSLA_FEED_URL =
  "https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=0001318605&type=8-K&dateb=&owner=include&count=10&output=atom";
export const ALPACA_NEWS_URL = "https://data.alpaca.markets/v1beta1/news?symbols=TSLA&limit=20";

export function parseRssItems(
  xml: string,
  input: { source: string; category: NewsEventCategory; retrievedAtUtc: string },
): StockNewsItem[] {
  const items: StockNewsItem[] = [];
  for (const block of blocks(xml, "item")) {
    const headline = textOf(block, "title");
    const url = textOf(block, "link") || textOf(block, "guid");
    const published = parseNewsTime(textOf(block, "pubDate"));
    const sourceItemId = textOf(block, "guid") || url;
    if (headline === "" || url === "" || sourceItemId === "") {
      continue;
    }
    items.push(toItem({
      source: input.source,
      sourceItemId,
      headline,
      publishedAtUtc: published,
      retrievedAtUtc: input.retrievedAtUtc,
      url,
      category: categorizeHeadline(headline, input.category),
      summary: emptyToNull(textOf(block, "description")),
    }));
  }
  return items;
}

export function parseSecAtom(
  xml: string,
  retrievedAtUtc: string,
): StockNewsItem[] {
  const items: StockNewsItem[] = [];
  for (const block of blocks(xml, "entry")) {
    const form = textOf(block, "filing-type") || categoryTerm(block) || "filing";
    const accession = textOf(block, "accession-number") || textOf(block, "id");
    const url = linkHref(block);
    const published = parseNewsTime(textOf(block, "updated") || textOf(block, "filing-date"));
    const itemsDesc = textOf(block, "items-desc");
    const headline = itemsDesc === ""
      ? `Tesla, Inc. filed a ${form}`
      : `Tesla, Inc. filed a ${form}: ${itemsDesc}`;
    if (accession === "" || url === "") {
      continue;
    }
    const category: NewsEventCategory = /\b2\.02\b/.test(itemsDesc) || /results of operations/i.test(itemsDesc)
      ? "earnings"
      : "sec_filing";
    items.push(toItem({
      source: "SEC EDGAR",
      sourceItemId: accession,
      headline,
      publishedAtUtc: published,
      retrievedAtUtc,
      url,
      category,
      summary: emptyToNull(textOf(block, "form-name") || textOf(block, "summary")),
    }));
  }
  return items;
}

export function parseAlpacaNews(body: unknown, retrievedAtUtc: string): StockNewsItem[] {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return [];
  }
  const news = (body as { news?: unknown }).news;
  if (!Array.isArray(news)) {
    return [];
  }
  const items: StockNewsItem[] = [];
  for (const row of news) {
    if (row === null || typeof row !== "object" || Array.isArray(row)) {
      continue;
    }
    const record = row as Record<string, unknown>;
    const headline = typeof record.headline === "string" ? record.headline.trim() : "";
    const url = typeof record.url === "string" ? record.url.trim() : "";
    const id = record.id === undefined || record.id === null ? "" : String(record.id);
    const source = typeof record.source === "string" && record.source.trim() !== "" ? record.source.trim() : "Alpaca News";
    const published = typeof record.created_at === "string" ? parseUtcTimestamp(record.created_at) : null;
    const symbols = Array.isArray(record.symbols) ? record.symbols : [];
    if (headline === "" || url === "" || id === "" || !symbols.includes("TSLA")) {
      continue;
    }
    items.push(toItem({
      source: `Alpaca News/${source}`,
      sourceItemId: id,
      headline,
      publishedAtUtc: published,
      retrievedAtUtc,
      url,
      category: categorizeHeadline(headline, "headline"),
      summary: typeof record.summary === "string" ? record.summary : null,
    }));
  }
  return items;
}

export function dedupeNews(items: readonly StockNewsItem[]): StockNewsItem[] {
  const seen = new Set<string>();
  const out: StockNewsItem[] = [];
  for (const item of items) {
    const keys = [
      `${item.source}|${item.sourceItemId}`,
      item.url,
      `${item.headline.toLowerCase()}|${item.publishedAtUtc ?? ""}`,
    ];
    if (keys.some((key) => seen.has(key))) {
      continue;
    }
    for (const key of keys) {
      seen.add(key);
    }
    out.push(item);
  }
  return out;
}

function toItem(input: {
  source: string;
  sourceItemId: string;
  headline: string;
  publishedAtUtc: string | null;
  retrievedAtUtc: string;
  url: string;
  category: NewsEventCategory;
  summary: string | null;
}): StockNewsItem {
  const classified = classifyNews({
    headline: input.headline,
    summary: input.summary,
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
    summary: input.summary,
  };
}

function blocks(xml: string, tag: string): string[] {
  const pattern = new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, "gi");
  return xml.match(pattern) ?? [];
}

function textOf(block: string, tag: string): string {
  const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  const match = pattern.exec(block);
  return decodeXml((match?.[1] ?? "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).trim();
}

function linkHref(block: string): string {
  const href = /<link\b[^>]*href="([^"]+)"/i.exec(block);
  if (href?.[1] !== undefined) {
    return decodeXml(href[1]).trim();
  }
  return textOf(block, "link");
}

function categoryTerm(block: string): string {
  const match = /<category\b[^>]*term="([^"]+)"/i.exec(block);
  return match?.[1]?.trim() ?? "";
}

function parseNewsTime(value: string): string | null {
  if (value.trim() === "") {
    return null;
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return new Date(parsed).toISOString();
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function emptyToNull(value: string): string | null {
  return value === "" ? null : value;
}
