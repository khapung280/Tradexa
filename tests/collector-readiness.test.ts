import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readCollectorReadiness } from "../src/agentController/collectorReadiness.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("collector readiness", () => {
  it("counts only the active epoch and does not authorize a start", () => {
    const directory = mkdtempSync(join(tmpdir(), "tradexa-candles-"));
    dirs.push(directory);
    const fingerprint = "ab".repeat(32);
    const hourly = 1_700_000_000_000;
    const fourHour = 1_700_014_400_000;
    const line = (period: "H1" | "H4", timeMs: number) => JSON.stringify({
      v: 1,
      environment: "DEMO",
      instrument: "EURUSD",
      period,
      offerSide: "BID",
      timeMs,
      open: 1.1,
      high: 1.2,
      low: 1.05,
      close: 1.15,
      volume: 10,
      origin: period === "H1" ? "on_bar" : "bar_feed",
      accountFingerprint: fingerprint,
      acceptance: "accepted",
      continuity: "epoch_start",
      epochId: `e-${timeMs}`,
      acceptedAtMs: timeMs,
    });
    const storePath = join(directory, "eurusd-bid.jsonl");
    writeFileSync(storePath, `${line("H1", hourly)}\n${line("H4", fourHour)}\n`);
    const readiness = readCollectorReadiness({
      storePath,
      holdPath: join(directory, "supervisor.hold.json"),
      collectionDir: directory,
    });
    expect(readiness.h1Accepted).toBe(1);
    expect(readiness.h4Accepted).toBe(1);
    expect(readiness.warmupRequired).toBe(200);
    expect(readiness.collectorStartAuthorized).toBe(false);
    expect(readiness.ordersEnabled).toBe(false);
    expect(readiness.holdPresent).toBe(false);
    const printed = JSON.stringify(readiness);
    expect(printed).not.toContain(fingerprint);
    expect(printed).not.toContain("1.1");
    expect(readCollectorReadiness({
      storePath: "E:/historical-production/eurusd-bid.jsonl",
      holdPath: join(directory, "missing-hold.json"),
      collectionDir: directory,
    }).storeStatus).toBe("protected_path_rejected");
  });
});
