import { SETTLE_SECONDS, type TraderEntryBar, type TraderEntryChart } from "../trader-entry/types.js";
import { TraderPaperSimError } from "./errors.js";
import type { PaperSimBar } from "./types.js";

const STEP = 300;

export function completedBars(chart: TraderEntryChart, nowMs: number): PaperSimBar[] {
  if (chart.bars.length === 0) {
    throw new TraderPaperSimError(`no market data for ${chart.symbol}. No OHLCV was invented.`);
  }
  const nowTs = Math.floor(nowMs / 1000);
  const out: PaperSimBar[] = [];
  const seen = new Set<number>();
  for (const bar of chart.bars) {
    assertBar(bar, chart.symbol);
    if (bar.t % STEP !== 0) continue;
    if (seen.has(bar.t)) throw new TraderPaperSimError(`duplicate candles for ${chart.symbol}. No bar was invented.`);
    seen.add(bar.t);
    const endTs = bar.t + STEP;
    const complete = endTs <= nowTs && (chart.dataTime === null || chart.dataTime >= endTs || nowTs >= endTs + SETTLE_SECONDS);
    out.push({ t: bar.t, o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v, complete });
  }
  return out.sort((left, right) => left.t - right.t);
}

export function lastCompleted(bars: readonly PaperSimBar[]): PaperSimBar | null {
  for (let i = bars.length - 1; i >= 0; i -= 1) {
    const bar = bars[i];
    if (bar?.complete) return bar;
  }
  return null;
}

export function assertFresh(bars: readonly PaperSimBar[], nowMs: number, freshnessMinutes: number, symbol: string): void {
  const last = lastCompleted(bars);
  if (last === null) {
    throw new TraderPaperSimError(`no completed candle for ${symbol}. Incomplete candles are not used for fills.`);
  }
  const ageMs = nowMs - (last.t + STEP) * 1000;
  if (ageMs > freshnessMinutes * 60_000) {
    throw new TraderPaperSimError(`stale market data for ${symbol}: last completed bar is older than ${freshnessMinutes} minutes. No price was invented.`);
  }
}

export function assertProvider(chart: TraderEntryChart, expectedProvider: string | null, expectedFeed: string | null): void {
  if (expectedProvider !== null && chart.source !== expectedProvider) {
    throw new TraderPaperSimError(`provider mismatch: state is ${expectedProvider} but data is ${chart.source}. Providers are never mixed in a simulated trade.`);
  }
  if (expectedFeed !== null && chart.feed !== expectedFeed) {
    throw new TraderPaperSimError(`feed mismatch: state is ${expectedFeed} but data is ${chart.feed}. Feeds are never mixed in a simulated trade.`);
  }
}

function assertBar(bar: TraderEntryBar, symbol: string): void {
  if (![bar.t, bar.o, bar.h, bar.l, bar.c].every((value) => Number.isFinite(value))) {
    throw new TraderPaperSimError(`invalid OHLCV for ${symbol}. No price was invented.`);
  }
  if (!(bar.h >= bar.l) || !(bar.h >= bar.o) || !(bar.h >= bar.c) || !(bar.l <= bar.o) || !(bar.l <= bar.c) || !(bar.c > 0)) {
    throw new TraderPaperSimError(`invalid OHLCV for ${symbol}. No price was invented.`);
  }
}
