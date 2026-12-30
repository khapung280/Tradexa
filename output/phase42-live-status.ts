import { readFileSync } from "node:fs";

const entry = JSON.parse(readFileSync("trader/entry.json", "utf8")) as {
  symbol?: string;
  status?: string;
  setup?: string;
  date?: string;
  time?: string;
  bar_index?: number;
  interval?: string;
  source?: string;
  feed?: string;
};
console.log(JSON.stringify({
  symbol: entry.symbol ?? null,
  status: entry.status ?? null,
  setup: entry.setup ?? null,
  date: entry.date ?? null,
  time: entry.time ?? null,
  bar_index: entry.bar_index ?? null,
  interval: entry.interval ?? null,
  source: entry.source ?? null,
  feed: entry.feed ?? null,
}, null, 2));
