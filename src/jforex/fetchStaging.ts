import { mkdirSync, renameSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { readHistoricalSegments } from "./historicalSegments.js";

export function stagingPaths(stagingRoot: string, segmentId: string): {
  scanRoot: string;
  segmentDir: string;
  attemptsRoot: string;
} {
  const scanRoot = resolve(stagingRoot, "segments");
  return {
    scanRoot,
    segmentDir: resolve(scanRoot, segmentId),
    attemptsRoot: resolve(stagingRoot, "attempts"),
  };
}

export function promoteValidatedSegment(
  scanRoot: string,
  segmentId: string,
  publishedRoot: string,
): { ok: true; published: string } | { ok: false; reason: string } {
  const read = readHistoricalSegments(scanRoot);
  if (!read.ok) {
    return read;
  }
  if (!read.value.some((segment) => segment.segmentId === segmentId)) {
    return { ok: false, reason: "segment_not_in_scan" };
  }
  const published = resolve(publishedRoot, segmentId);
  if (existsSync(published)) {
    return { ok: false, reason: "segment_already_published" };
  }
  mkdirSync(publishedRoot, { recursive: true });
  renameSync(resolve(scanRoot, segmentId), published);
  return { ok: true, published };
}
