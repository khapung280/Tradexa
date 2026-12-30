import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { parseNow } from "../src/trader-entry/time.ts";
import { assessFromFiles } from "../src/trader-risk/run.ts";
import {
  historicalRiskLimitation,
  resolveRiskInputMode,
  riskInputPaths,
  writeLiveRiskInputs,
} from "../src/trader-risk/inputs.ts";
import { readPaperBrokerState } from "../src/trader-paperbroker/persist.ts";
import type { PaperBrokerHttpRequest, PaperBrokerHttpTransport } from "../src/trader-paperbroker/types.ts";
import type { TraderScannerHttpRequest, TraderScannerHttpTransport } from "../src/trader-scanner/provider/alpaca.ts";
import { readStockMarketDataConfig } from "../src/stocks/config/alpaca.ts";
import { selectPaperIexEnv } from "../src/trader-alpaca-auth/run.ts";

const KEY = "paperkeyid01";
const SECRET = "papersecret01";
const CFG = "tests/fixtures/trader-budget/paper-config.test.json";
const PAPER_CFG = "tests/fixtures/trader-paperbroker/config.example.json";

function env(): NodeJS.ProcessEnv {
  return {
    ALPACA_PAPER_API_KEY_ID: KEY,
    ALPACA_PAPER_SECRET_KEY: SECRET,
    ALPACA_API_KEY_ID: "marketdatakey01",
    ALPACA_API_SECRET_KEY: "marketdatasecret01",
    ALPACA_MARKET_DATA_ENABLED: "true",
    ALPACA_MARKET_DATA_CREDENTIAL_SOURCE: "paper",
  };
}

function work() {
  const dir = mkdtempSync(join(tmpdir(), "trader-risk-inputs-"));
  mkdirSync(join(dir, "state"), { recursive: true });
  mkdirSync(join(dir, "paperbroker"), { recursive: true });
  writeFileSync(join(dir, "config.json"), readFileSync(CFG));
  writeFileSync(join(dir, "paperbroker", "config.json"), readFileSync(PAPER_CFG));
  return dir;
}

function paperTransport(): { transport: PaperBrokerHttpTransport; calls: PaperBrokerHttpRequest[] } {
  const calls: PaperBrokerHttpRequest[] = [];
  return {
    calls,
    transport: async (request) => {
      calls.push(request);
      if (request.method !== "GET") throw new Error("submission attempted");
      const url = new URL(request.url);
      if (url.pathname === "/v2/account") {
        return {
          status: 200,
          body: JSON.stringify({
            id: "acct-paper-1",
            account_number: "PA12345678",
            status: "ACTIVE",
            currency: "USD",
            cash: "100000",
            buying_power: "200000",
            equity: "100000",
            last_equity: "100000",
            trading_blocked: false,
            account_blocked: false,
          }),
          headers: {},
        };
      }
      if (url.pathname === "/v2/positions" || url.pathname === "/v2/orders") {
        return { status: 200, body: "[]", headers: {} };
      }
      return { status: 404, body: "{}", headers: {} };
    },
  };
}

function scannerTransport(nowMs: number, mid = 159.4): TraderScannerHttpTransport {
  return async (request: TraderScannerHttpRequest) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith("/quotes/latest")) {
      return {
        status: 200,
        body: JSON.stringify({
          quote: { t: new Date(nowMs).toISOString(), bp: mid - 0.1, ap: mid + 0.1 },
        }),
      };
    }
    if (url.pathname === "/v2/stocks/bars/latest") {
      return {
        status: 200,
        body: JSON.stringify({
          bars: { PG: { t: new Date(nowMs).toISOString(), c: 159.4 } },
        }),
      };
    }
    return { status: 404, body: "{}" };
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("trader-risk inputs", () => {
  it("treats a clock more than 15 minutes from now as historical", () => {
    expect(resolveRiskInputMode(Date.now())).toBe("live");
    expect(resolveRiskInputMode(Date.parse("2026-10-16T13:50:00Z"))).toBe("historical");
    expect(resolveRiskInputMode(Date.now(), "historical")).toBe("historical");
  });

  it("refuses to write live paper inputs for a historical clock", async () => {
    const dir = work();
    await expect(writeLiveRiskInputs({
      workDir: dir,
      nowMs: Date.parse("2026-10-16T13:50:00Z"),
      env: env(),
    })).rejects.toThrow(/historical clock|today's paper account was not substituted/i);
  });

  it("writes portfolio, prices, and broker state from fresh paper and IEX snapshots", async () => {
    const dir = work();
    const nowMs = Date.now();
    const paper = paperTransport();
    const result = await writeLiveRiskInputs({
      workDir: dir,
      nowMs,
      env: env(),
      symbols: ["PG"],
      transport: paper.transport,
      scannerTransport: scannerTransport(nowMs),
    });
    expect(result.wrotePortfolio).toBe(true);
    expect(result.wrotePrices).toBe(true);
    expect(result.wroteBroker).toBe(true);
    expect(result.ordersEnabled).toBe(false);
    expect(paper.calls.every((call) => call.method === "GET")).toBe(true);
    const portfolio = JSON.parse(readFileSync(join(dir, "portfolio.json"), "utf8")) as { cash: number; source: string; allocated_budget: number };
    expect(portfolio.source).toBe("alpaca_paper");
    expect(portfolio.cash).toBe(100000);
    expect(portfolio.allocated_budget).toBe(5000);
    const prices = JSON.parse(readFileSync(join(dir, "prices.json"), "utf8")) as { source: string; prices: Record<string, number> };
    expect(prices.source).toBe("alpaca_iex");
    expect(prices.prices.PG).toBeGreaterThan(0);
    const broker = JSON.parse(readFileSync(join(dir, "state", "broker.json"), "utf8")) as { orders: unknown[]; source: string };
    expect(broker.source).toBe("trader-paperbroker");
    expect(Array.isArray(broker.orders)).toBe(true);
    expect(readPaperBrokerState(join(dir, "paperbroker", "state.json"))?.paper_verified).toBe(true);
  });

  it("lets Risk assess a genuine order from the written live inputs", async () => {
    const dir = work();
    const nowMs = parseNow("2026-10-19 10:15");
    vi.useFakeTimers({ toFake: ["Date"], now: nowMs });
    writeFileSync(join(dir, "orders.json"), readFileSync("tests/fixtures/trader-risk/orders-tsla.json"));
    await writeLiveRiskInputs({
      workDir: dir,
      nowMs,
      env: env(),
      symbols: ["TSLA"],
      transport: paperTransport().transport,
      scannerTransport: scannerTransport(nowMs, 364.18),
    });
    const assessment = assessFromFiles({
      ordersPath: join(dir, "orders.json"),
      configPath: join(dir, "config.json"),
      portfolioPath: join(dir, "portfolio.json"),
      pricesPath: join(dir, "prices.json"),
      statePath: join(dir, "state", "broker.json"),
      outPath: join(dir, "state", "risk.json"),
      nowMs,
      write: true,
      requirePaperBudget: true,
    });
    expect(assessment.results[0]?.verdict).toBe("PASS");
    expect(assessment.results[0]?.warnings.join(" ")).not.toMatch(/not used/);
    expect(assessment.ordersEnabled).toBe(false);
  });

  it("refuses a stale IEX price while the regular session is open and writes nothing", async () => {
    const dir = work();
    const nowMs = parseNow("2026-12-23 14:00");
    vi.useFakeTimers({ toFake: ["Date"], now: nowMs });
    await expect(writeLiveRiskInputs({
      workDir: dir,
      nowMs,
      env: env(),
      transport: paperTransport().transport,
      scannerTransport: scannerTransport(nowMs - 60 * 60_000),
    })).rejects.toThrow(/stale IEX price/);
    for (const file of ["portfolio.json", "prices.json", join("state", "broker.json")]) {
      expect(existsSync(join(dir, file))).toBe(false);
    }
  });

  it("treats the afternoon of an early-close day as closed and marks the last price stale", async () => {
    const dir = work();
    const nowMs = parseNow("2026-12-24 14:00");
    vi.useFakeTimers({ toFake: ["Date"], now: nowMs });
    await writeLiveRiskInputs({
      workDir: dir,
      nowMs,
      env: env(),
      transport: paperTransport().transport,
      scannerTransport: scannerTransport(nowMs - 60 * 60_000),
    });
    const prices = JSON.parse(readFileSync(join(dir, "prices.json"), "utf8")) as { detail: Record<string, { freshness: string }> };
    expect(prices.detail.PG?.freshness).toBe("stale");
  });

  it("reports missing historical portfolio and broker evidence without inventing it", () => {
    const dir = work();
    const limitation = historicalRiskLimitation(riskInputPaths(dir));
    expect(limitation).toMatch(/historical Risk evidence is unavailable/);
    expect(limitation).toMatch(/was not substituted/);
  });

  it("overlays paper IEX credentials for dashboard TimeMachine", async () => {
    const selected = selectPaperIexEnv({
      ALPACA_API_KEY_ID: "marketdatakey01",
      ALPACA_API_SECRET_KEY: "marketdatasecret01",
      ALPACA_PAPER_API_KEY_ID: KEY,
      ALPACA_PAPER_SECRET_KEY: SECRET,
      ALPACA_MARKET_DATA_ENABLED: "true",
    });
    const config = readStockMarketDataConfig(selected);
    expect(config.ok).toBe(true);
    if (config.ok) expect(config.credentialSource).toBe("paper");
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-timemachine",
      search: new URLSearchParams("mode=show"),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: Date.now(),
      token: null,
      traderTimemachineAllowNetwork: false,
    });
    expect(response.status).toBe(200);
    expect(response.body).not.toContain(SECRET);
  });
});
