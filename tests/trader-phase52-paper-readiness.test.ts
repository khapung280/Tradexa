import { describe, expect, it } from "vitest";
import { handleDashboardRequest } from "../src/web/api.ts";
import { selectPaperIexEnv } from "../src/trader-alpaca-auth/run.ts";
import { readStockMarketDataConfig } from "../src/stocks/config/alpaca.ts";
import { inspectPaperBudgetConfig } from "../src/trader-budget/paperConfig.ts";
import { TRADER_PAPER_ORDER_SUBMISSION_ENABLED } from "../src/trader-paperbroker/types.ts";
import { DEFAULT_TRADER_SCANNER_UNIVERSE } from "../src/trader-scanner/universe.ts";

const DATA_KEY = "datakeyid01";
const DATA_SECRET = "datasecret01";
const PAPER_KEY = "paperkeyid01";
const PAPER_SECRET = "papersecret01";

function mixedEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ALPACA_MARKET_DATA_ENABLED: "true",
    ALPACA_DATA_FEED: "iex",
    ALPACA_API_KEY_ID: DATA_KEY,
    ALPACA_API_SECRET_KEY: DATA_SECRET,
    ALPACA_PAPER_API_KEY_ID: PAPER_KEY,
    ALPACA_PAPER_SECRET_KEY: PAPER_SECRET,
    ...extra,
  };
}

describe("phase 52 paper readiness configuration", () => {
  it("keeps the approved $10,000 paper allocation and scanner universe", () => {
    const inspection = inspectPaperBudgetConfig("trader/config.json");
    expect(inspection.status).toBe("VALID");
    expect(inspection.config?.budget).toBe(10000);
    expect(inspection.config?.max_loss_per_trade_usd).toBe(50);
    expect(inspection.config?.max_position_pct).toBe(20);
    expect(inspection.config?.max_order_usd).toBe(2000);
    expect(inspection.config?.cash_buffer_pct).toBe(20);
    expect(inspection.config?.max_daily_loss_usd).toBe(150);
    expect(inspection.config?.max_trades_per_day).toBe(3);
    expect(inspection.config?.max_concurrent_positions).toBe(3);
    expect(inspection.config?.min_reward_risk).toBe(1);
    expect(inspection.config?.allowed_symbols).toEqual(DEFAULT_TRADER_SCANNER_UNIVERSE.map((item) => item.symbol));
    expect(TRADER_PAPER_ORDER_SUBMISSION_ENABLED).toBe(false);
  });

  it("selects paper IEX credentials without falling back to market-data keys", () => {
    const selected = selectPaperIexEnv(mixedEnv());
    const config = readStockMarketDataConfig(selected);
    expect(config.ok).toBe(true);
    if (config.ok) {
      expect(config.credentialSource).toBe("paper");
      expect(config.keyId).toBe(PAPER_KEY);
      expect(config.secretKey).toBe(PAPER_SECRET);
    }
    const missingPaper = readStockMarketDataConfig(selectPaperIexEnv(mixedEnv({
      ALPACA_PAPER_API_KEY_ID: "",
      ALPACA_PAPER_SECRET_KEY: "",
    })));
    expect(missingPaper.ok).toBe(false);
    if (!missingPaper.ok) expect(missingPaper.reason).toBe("missing_credentials");
    const defaultSource = readStockMarketDataConfig(mixedEnv());
    expect(defaultSource.ok).toBe(true);
    if (defaultSource.ok) expect(defaultSource.credentialSource).toBe("market_data");
  });
});

describe("phase 52 dashboard paper IEX selection", () => {
  it("uses paper keys for scanner GET and does not fall back", async () => {
    const keys: string[] = [];
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-scanner",
      search: new URLSearchParams("symbol=AAPL"),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: Date.parse("2026-12-22T22:00:00.000Z"),
      token: null,
      traderScannerEnv: mixedEnv(),
      traderScannerAllowNetwork: true,
      traderScannerTransport: async (request) => {
        keys.push(request.headers["APCA-API-KEY-ID"] ?? "");
        expect(request.method).toBe("GET");
        expect(request.url).toContain("feed=iex");
        return { status: 401, body: "unauthorized" };
      },
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as { credentialSource: string; ordersEnabled: boolean; liveTrading: boolean };
    expect(body.credentialSource).toBe("paper");
    expect(body.ordersEnabled).toBe(false);
    expect(body.liveTrading).toBe(false);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.every((item) => item === PAPER_KEY)).toBe(true);
    expect(keys.includes(DATA_KEY)).toBe(false);
  });

  it("fails closed on the scanner dashboard when paper keys are missing", async () => {
    const keys: string[] = [];
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-scanner",
      search: new URLSearchParams("symbol=AAPL"),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: Date.parse("2026-12-22T22:00:00.000Z"),
      token: null,
      traderScannerEnv: mixedEnv({
        ALPACA_PAPER_API_KEY_ID: "",
        ALPACA_PAPER_SECRET_KEY: "",
      }),
      traderScannerAllowNetwork: true,
      traderScannerTransport: async (request) => {
        keys.push(request.headers["APCA-API-KEY-ID"] ?? "");
        return { status: 200, body: JSON.stringify({ bars: {}, next_page_token: null }) };
      },
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as { scanStatus: string; providerAvailable: boolean; credentialSource: string };
    expect(body.credentialSource).toBe("paper");
    expect(body.providerAvailable).toBe(false);
    expect(body.scanStatus).toBe("DATA_UNAVAILABLE");
    expect(keys).toEqual([]);
  });

  it("shows paper budget limits on the read-only PaperReadiness dashboard", async () => {
    const response = await handleDashboardRequest({
      method: "GET",
      path: "/api/trader-paperreadiness",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: Date.now(),
      token: null,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as {
      credentialSource: string;
      budgetStatus: string;
      configuredAllocation: number | null;
      maxLossPerTrade: number | null;
      maxOrderUsd: number | null;
      maxDailyLossUsd: number | null;
      maxTradesPerDay: number | null;
      maxConcurrentPositions: number | null;
      minRewardRisk: number | null;
      allowedSymbolCount: number | null;
      orderAuthorized: boolean;
      submissionEnabled: boolean;
    };
    expect(body.credentialSource).toBe("paper");
    expect(body.budgetStatus).toBe("VALID");
    expect(body.configuredAllocation).toBe(10000);
    expect(body.maxLossPerTrade).toBe(50);
    expect(body.maxOrderUsd).toBe(2000);
    expect(body.maxDailyLossUsd).toBe(150);
    expect(body.maxTradesPerDay).toBe(3);
    expect(body.maxConcurrentPositions).toBe(3);
    expect(body.minRewardRisk).toBe(1);
    expect(body.allowedSymbolCount).toBe(20);
    expect(body.orderAuthorized).toBe(false);
    expect(body.submissionEnabled).toBe(false);
    const posted = await handleDashboardRequest({
      method: "POST",
      path: "/api/trader-paperreadiness",
      search: new URLSearchParams(),
      peer: "127.0.0.1",
      authorization: null,
      nowMs: Date.now(),
      token: null,
    });
    expect(posted.status).toBe(405);
  });
});
