import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appendOandaCandle } from "../src/oanda/ledger.js";
import { handleDashboardRequest } from "../src/web/api.js";

const NOW = Date.UTC(2026, 11, 20, 18, 0, 0);
const ACCOUNT = "101-001-9999999-001";
const TOKEN = "practice-token-value";
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function request(path: string, extras: Partial<Parameters<typeof handleDashboardRequest>[0]> = {}) {
  return handleDashboardRequest({
    method: "GET",
    path,
    search: new URLSearchParams(),
    peer: "127.0.0.1",
    authorization: null,
    nowMs: NOW,
    token: null,
    ...extras,
  });
}

describe("OANDA signal report API", () => {
  it("serves a read-only JSON report and leaves the JForex route unchanged", async () => {
    const missing = await request("/api/oanda-signal", { oandaLedgerPath: join(tmpdir(), "missing-oanda.jsonl") });
    expect(missing.status).toBe(200);
    const missingBody = JSON.parse(missing.body) as { combined: { finalStatus: string; evidenceStatus: string }; signalEligible: boolean };
    expect(missingBody.combined.finalStatus).toBe("NOT_EVALUATED");
    expect(missingBody.combined.evidenceStatus).toBe("EVIDENCE_INCOMPLETE");
    expect(missingBody.signalEligible).toBe(false);
    expect(missing.body.includes(ACCOUNT)).toBe(false);
    expect(missing.body.includes(TOKEN)).toBe(false);

    const posted = await request("/api/oanda-signal", { method: "POST" });
    expect(posted.status).toBe(405);
    expect(posted.body).toContain("ordersEnabled");

    const directory = mkdtempSync(join(tmpdir(), "tradexa-oanda-api-"));
    directories.push(directory);
    const ledgerPath = join(directory, "eurusd-bid.jsonl");
    const open = Date.UTC(2026, 11, 14, 10, 0, 0);
    expect(appendOandaCandle(ledgerPath, {
      accountId: ACCOUNT,
      candle: { complete: true, volume: 1, time: new Date(open).toISOString(), bid: { o: "1.10000", h: "1.20000", l: "1.00000", c: "1.15000" } },
      granularity: "H1",
      acquisition: "historical_rest",
      acceptedAtMs: open + 3_600_000,
      nowMs: NOW,
    }).ok).toBe(true);
    const before = readFileSync(ledgerPath);
    const first = await request("/api/oanda-signal", { oandaLedgerPath: ledgerPath });
    const second = await request("/api/oanda-signal", { oandaLedgerPath: ledgerPath });
    expect(first.status).toBe(200);
    expect(second.body).toBe(first.body);
    const report = JSON.parse(first.body) as {
      h1: unknown[];
      h4: unknown[];
      combined: { totalDecisions: number; finalStatus: string; evidenceStatus: string; classifierVerdict: string | null };
      ordersEnabled: boolean;
      liveTrading: boolean;
      activeProvider: string;
      signalEligible: boolean;
    };
    expect(report.h1.length + report.h4.length).toBe(report.combined.totalDecisions);
    expect(report.combined.finalStatus).not.toBe("CONFIRMED_BUY");
    expect(report.combined.finalStatus).not.toBe("CONFIRMED_SELL");
    expect(report.ordersEnabled).toBe(false);
    expect(report.liveTrading).toBe(false);
    expect(report.signalEligible).toBe(false);
    expect(report.activeProvider).toBe("jforex");
    expect(readFileSync(ledgerPath).equals(before)).toBe(true);
    expect(first.body.includes(ACCOUNT)).toBe(false);

    const demo = await request("/api/demo-signal");
    expect(demo.status).toBe(200);
    expect(demo.body).not.toContain("NO_CONFIRMED_SIGNAL");

    const production = join(process.cwd(), "output/oanda-practice-candles/eurusd-bid.jsonl");
    if (existsSync(production)) {
      const hash = createHash("sha256").update(readFileSync(production)).digest("hex");
      await request("/api/oanda-signal", { oandaLedgerPath: ledgerPath });
      expect(createHash("sha256").update(readFileSync(production)).digest("hex")).toBe(hash);
    }
  });
});
