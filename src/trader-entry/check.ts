import { readTraderEntryConfig } from "./config.js";
import { describeTraderEntry } from "./describe.js";
import { evaluateTraderEntry, unavailableResult } from "./evaluate.js";
import { TraderEntryError } from "./errors.js";
import { readTraderEntryOptions } from "./options.js";
import { alreadyTriggered, DEFAULT_ENTRY_PATH, entryDocument, writeEntryDocument } from "./persist.js";
import type { TraderEntryChartProvider } from "./provider/contract.js";
import { parseNow } from "./time.js";
import type { TraderEntryResult } from "./types.js";

export async function checkTraderEntry(input: {
  readonly symbol: string;
  readonly provider: TraderEntryChartProvider;
  readonly nowMs?: number;
  readonly nowText?: string | null;
  readonly setup?: string | null;
  readonly orMinutes?: string | number | null;
  readonly interval?: string | null;
  readonly level?: string | number | null;
  readonly minVolumeX?: string | number | null;
  readonly side?: string | null;
  readonly write?: boolean;
  readonly writePath?: string;
  readonly configPath?: string;
}): Promise<{ result: TraderEntryResult; lines: string[]; wrote: boolean }> {
  const cfg = readTraderEntryConfig(input.configPath ?? "trader/config.json");
  const options = readTraderEntryOptions({
    setup: input.setup ?? null,
    orMinutes: input.orMinutes ?? null,
    interval: input.interval ?? null,
    level: input.level ?? null,
    minVolumeX: input.minVolumeX ?? null,
    side: input.side ?? null,
    cfg,
  });
  let nowMs = input.nowMs ?? parseNow(input.nowText ?? null);
  const symbol = input.symbol.trim().toUpperCase();
  const description = input.provider.describe();
  let result: TraderEntryResult;
  try {
    if (!description.available) {
      result = unavailableResult({
        symbol,
        setup: options.setup,
        interval: options.interval,
        orMinutes: options.orMinutes,
        nowMs,
        reason: description.reason ?? "No market-data provider is available. No candle was invented.",
        source: description.providerId,
        feed: description.feed,
      });
    } else {
      const chart = await input.provider.getChart(symbol, options.interval, nowMs);
      if (input.nowMs === undefined && (input.nowText === null || input.nowText === undefined || input.nowText === "") && chart.source === "offline" && chart.dataTime !== null) {
        nowMs = chart.dataTime * 1000;
      }
      result = evaluateTraderEntry(chart, nowMs, options);
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : "provider_error";
    result = unavailableResult({
      symbol,
      setup: options.setup,
      interval: options.interval,
      orMinutes: options.orMinutes,
      nowMs,
      reason: `${reason}. No candle was invented.`,
      source: description.providerId,
      feed: description.feed,
    });
  }

  const prior = alreadyTriggered({
    path: input.writePath ?? DEFAULT_ENTRY_PATH,
    symbol,
    setup: options.setup,
    date: result.date,
  });
  if (prior !== null && result.status !== "triggered") {
    result = {
      ...result,
      status: "triggered",
      displayStatus: "TRIGGERED",
      reason: `A trigger for this setup was already recorded at ${prior.time ?? "the first close"}. Later waiting or expired results do not replace it.`,
      trigger: result.trigger ?? {
        time: prior.time ?? "",
        closeTime: prior.time ?? "",
        barStart: prior.bar_start ?? "",
        barIndex: prior.bar_index ?? 0,
        price: prior.price ?? 0,
        close: prior.price ?? 0,
        volume: null,
        volumeX: null,
        pctOver: 0,
        late: true,
      },
    };
  }

  let wrote = false;
  if (input.write === true) {
    const saved = writeEntryDocument(input.writePath ?? DEFAULT_ENTRY_PATH, entryDocument(result, nowMs));
    wrote = saved.written;
  }
  return { result, lines: describeTraderEntry(result), wrote };
}

export function assertSymbol(symbol: string): string {
  const key = symbol.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.]{0,9}$/.test(key)) throw new TraderEntryError("The symbol is invalid.");
  return key;
}
