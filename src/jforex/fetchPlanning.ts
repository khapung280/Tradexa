import { isClosedForexMinute, type LiveCandle } from "./liveCandles.js";
import type { HistoricalSegment } from "./historicalSegments.js";

/**
 * Resumable repair planning over the append-only segment chain.
 * The anchor is the last published candle: the production endpoint when nothing
 * is published, otherwise the endpoint of the newest published segment.
 * Nothing here writes, fetches, or touches the production scheduler.
 */
const MINUTE_MS = 60_000;
export const MAX_OPEN_CHUNK_MINUTES = 360;
export const DEFAULT_MAX_CHUNKS_PER_RUN = 6;

export type ChunkPlan = {
  requests: { fromMs: number; toMs: number; minutes: number }[];
  closures: { fromMs: number; toMs: number }[];
  bounded: boolean;
  plannedRequests: number;
  endMs: number | null;
};

export function repairAnchor(
  productionEndpoint: LiveCandle,
  segments: readonly HistoricalSegment[],
): { anchor: LiveCandle; segmentId: string } {
  let anchor = productionEndpoint;
  for (const segment of segments) {
    const last = segment.candles[segment.candles.length - 1];
    if (last !== undefined && last.timeMs > anchor.timeMs) {
      anchor = last;
    }
  }
  return { anchor, segmentId: segmentIdFor(anchor.timeMs) };
}

export function segmentIdFor(anchorMs: number): string {
  const date = new Date(anchorMs);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `eurusd-m1-${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}t${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}z`;
}

export function maxChunksPerRun(env: NodeJS.ProcessEnv): number {
  const raw = env.TRADEXA_FETCH_MAX_CHUNKS;
  if (raw === undefined || raw.length === 0) {
    return DEFAULT_MAX_CHUNKS_PER_RUN;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 64) {
    return DEFAULT_MAX_CHUNKS_PER_RUN;
  }
  return value;
}

/** Mirror of the Java weekend-aware planner, truncated to maxChunks requests. */
export function boundedChunkPlan(startMs: number, endMs: number, maxChunks: number): ChunkPlan {
  if (!minute(startMs) || !minute(endMs) || startMs > endMs || maxChunks < 1) {
    return { requests: [], closures: [], bounded: false, plannedRequests: 0, endMs: null };
  }
  const requests: { fromMs: number; toMs: number; minutes: number }[] = [];
  const closures: { fromMs: number; toMs: number }[] = [];
  let cursor = startMs;
  while (cursor <= endMs) {
    if (isClosedForexMinute(cursor)) {
      const closureStart = cursor;
      let next = cursor;
      while (next <= endMs && isClosedForexMinute(next)) {
        next += MINUTE_MS;
      }
      const closureEnd = Math.min(endMs, next - MINUTE_MS);
      if (closureStart <= closureEnd) {
        closures.push({ fromMs: closureStart, toMs: closureEnd });
      }
      cursor = next;
      continue;
    }
    let sessionEnd = endMs;
    for (let probe = cursor; probe <= endMs; probe += MINUTE_MS) {
      if (isClosedForexMinute(probe)) {
        sessionEnd = probe - MINUTE_MS;
        break;
      }
    }
    let chunkStart = cursor;
    while (chunkStart <= sessionEnd) {
      const chunkEnd = Math.min(chunkStart + (MAX_OPEN_CHUNK_MINUTES - 1) * MINUTE_MS, sessionEnd);
      requests.push({ fromMs: chunkStart, toMs: chunkEnd, minutes: (chunkEnd - chunkStart) / MINUTE_MS + 1 });
      chunkStart = chunkEnd + MINUTE_MS;
    }
    cursor = sessionEnd + MINUTE_MS;
  }
  const plannedRequests = requests.length;
  const bounded = maxChunks < plannedRequests;
  const kept = bounded ? requests.slice(0, maxChunks) : requests;
  const last = kept[kept.length - 1];
  return {
    requests: kept,
    closures,
    bounded,
    plannedRequests,
    endMs: last?.toMs ?? null,
  };
}

function minute(value: number): boolean {
  return Number.isInteger(value) && value > 0 && value % MINUTE_MS === 0;
}
