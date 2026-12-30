import { createHash, timingSafeEqual } from "node:crypto";
import { analyzeTimeframe } from "../analysis/technical.js";
import { ema, macd, rsi } from "../analysis/indicators.js";
import type { AiProvider } from "../ai/types.js";
import type { TokenBudget } from "../budget/ledger.js";
import { readAiConfig } from "../config/env.js";
import type { ChatStore } from "../db/store.js";
import { loadPerformanceCatalog } from "../decision/performance.js";
import type { DecisionRecord } from "../decision/record.js";
import { runDecision } from "../decision/run.js";
import { createLiveQuoteProvider } from "../market/liveQuote.js";
import {
  eurusdDatasetRoot,
  isNativeAnalysisTimeframe,
  readClosedNativeCandles,
  type NativeAnalysisTimeframe,
} from "../market/nativeCandles.js";
import { DEMO_COLLECTION_OUTPUT_ROOT } from "../jforex/demoCollectionRun.js";
import { observeCollectorControl, submitResumeRequest } from "../jforex/collectorResume.js";
import { registerDevice } from "../alerts/pushRegistry.js";
import { createPushTransport, deliverTestNotification, type PushTransport } from "../alerts/pushTransport.js";
import { queryCollectorSightings, type CollectorSighting } from "../jforex/demoCollectionSupervisor.js";
import { readOperationalOverview, type ProcessSighting, type TaskView } from "./operations.js";
import { DEFAULT_DEMO_DATABASE_PATH, readEmergencyHalt } from "../jforex/emergencyHalt.js";
import { DEFAULT_DEMO_CANDLE_STORE_PATH, readDemoSignalPanel } from "../jforex/demoSignalPanel.js";
import { OANDA_PRACTICE_LEDGER_RELATIVE_PATH, readOandaSignalReport } from "../oanda/readSignalReport.js";
import { buildPracticeReadinessReport } from "../oanda/practiceReadinessReport.js";
import { loadPracticeReadinessDashboard } from "../oanda/practiceReadinessLoad.js";
import { createDefaultPracticeReadTransport } from "../oanda/practiceReadTransport.js";
import type { OandaTransport } from "../oanda/client.js";
import { getDailyLossStatus } from "../risk/kill.js";
import { DEFAULT_RISK_LIMITS, type RiskLimits } from "../risk/limits.js";
import { handleStockDashboardRoute } from "../stocks/dashboard/routes.js";
import type { StockDashboardDeps } from "../stocks/dashboard/snapshot.js";
import { loadTraderScannerDashboard } from "../trader-scanner/dashboard.js";
import type { TraderScannerDataProvider } from "../trader-scanner/provider/contract.js";
import type { TraderScannerHttpTransport } from "../trader-scanner/provider/alpaca.js";
import { loadTraderEntryDashboard } from "../trader-entry/dashboard.js";
import type { TraderEntryChartProvider } from "../trader-entry/provider/contract.js";
import { loadTraderExitDashboard } from "../trader-exit/dashboard.js";
import { loadTraderTimemachineDashboard } from "../trader-timemachine/dashboard.js";
import { loadTraderRiskDashboard } from "../trader-risk/dashboard.js";
import { loadTraderIntegrationDashboard } from "../trader-integration/dashboard.js";
import { loadTraderPaperSimDashboard } from "../trader-papersim/dashboard.js";
import { loadTraderPaperBrokerDashboard } from "../trader-paperbroker/dashboard.js";
import { loadTraderPaperValidationDashboard } from "../trader-papervalidation/dashboard.js";
import { loadTraderPaperReadinessDashboard } from "../trader-paperreadiness/dashboard.js";
import { loadTraderPaperBudgetDashboard } from "../trader-budget/paperDashboard.js";
import { loadTraderMarketMonitorDashboard } from "../trader-market-monitor/dashboard.js";
import { loadTraderMonitorChart } from "../trader-market-monitor/chart.js";
import { loadTraderObservationDashboard } from "../trader-observation/dashboard.js";
import { selectPaperIexEnv } from "../trader-alpaca-auth/run.js";
import { inspectPaperBudgetConfig } from "../trader-budget/paperConfig.js";
import { readPaperBudgetState } from "../trader-budget/paperPersist.js";

export type DashboardRequest = {
  method: string;
  path: string;
  search: URLSearchParams;
  peer: string;
  authorization: string | null;
  host?: string;
  origin?: string | null;
  nowMs: number;
  token: string | null;
  store?: ChatStore;
  provider?: AiProvider | null;
  budget?: TokenBudget;
  riskLimits?: RiskLimits;
  demoCandleStorePath?: string;
  oandaLedgerPath?: string;
  practiceHalt?: unknown;
  practiceEnv?: NodeJS.ProcessEnv;
  practiceTransport?: OandaTransport;
  practiceSleep?: (ms: number) => Promise<void>;
  practiceClock?: () => number;
  operationsOutputRoot?: string;
  operationsCollectors?: () => ProcessSighting[] | "unknown";
  operationsTask?: () => TaskView;
  resumeCollectors?: () => CollectorSighting[] | "unknown";
  body?: string;
  pushTransport?: PushTransport;
  stockDashboard?: Omit<StockDashboardDeps, "nowMs">;
  traderScannerProvider?: TraderScannerDataProvider;
  traderScannerEnv?: NodeJS.ProcessEnv;
  traderScannerAllowNetwork?: boolean;
  traderScannerTransport?: TraderScannerHttpTransport;
  traderEntryProvider?: TraderEntryChartProvider;
  traderEntryEnv?: NodeJS.ProcessEnv;
  traderEntryAllowNetwork?: boolean;
  traderEntryWritePath?: string;
  traderEntryConfigPath?: string;
  traderEntryWatchlistPath?: string;
  traderExitProvider?: TraderEntryChartProvider;
  traderExitEnv?: NodeJS.ProcessEnv;
  traderExitAllowNetwork?: boolean;
  traderExitWritePath?: string;
  traderExitEntryPath?: string;
  traderExitConfigPath?: string;
  traderExitPlanPath?: string;
  traderTimemachineEnv?: NodeJS.ProcessEnv;
  traderTimemachineAllowNetwork?: boolean;
  traderTimemachinePlanPath?: string;
  traderTimemachineWritePath?: string;
  traderRiskOrdersPath?: string;
  traderRiskConfigPath?: string;
  traderRiskPortfolioPath?: string;
  traderRiskPricesPath?: string;
  traderRiskStatePath?: string;
  traderRiskPath?: string;
  traderIntegrationPath?: string;
  traderIntegrationWorkDir?: string;
  traderPaperSimStatePath?: string;
  traderPaperBrokerStatePath?: string;
  traderPaperValidationStatePath?: string;
  traderPaperReadinessStatePath?: string;
  traderPaperBudgetStatePath?: string;
  traderPaperBudgetConfigPath?: string;
  traderMarketMonitorStatePath?: string;
  traderMarketMonitorLockPath?: string;
  traderObservationStatePath?: string;
  traderObservationHistoryPath?: string;
  traderObservationEventsPath?: string;
  traderMarketMonitorChartCacheDir?: string;
  traderMarketMonitorChartAllowNetwork?: boolean;
  traderMarketMonitorChartBars?: readonly import("../trader-entry/types.js").TraderEntryBar[];
};

export type DashboardResponse = {
  status: number;
  contentType: string;
  body: string;
};

const DASHBOARD_PORT = "8787";

function configuredIpv4(name: string): string | null {
  const value = process.env[name]?.trim() ?? "";
  if (!dottedIpv4(value) || value === "0.0.0.0") return null;
  return value;
}

export function tailscaleBindIp(): string | null {
  return configuredIpv4("TAILSCALE_BIND_IP");
}

export function tailscaleAllowedPeerIp(): string | null {
  return configuredIpv4("TAILSCALE_ALLOWED_PEER_IP");
}

export function tailscaleAllowedHost(): string | null {
  const bind = tailscaleBindIp();
  const host = process.env.TAILSCALE_ALLOWED_HOST?.trim() ?? "";
  if (bind === null || host !== `${bind}:${DASHBOARD_PORT}`) return null;
  return host;
}

export function tailscaleAllowedOrigin(): string | null {
  const host = tailscaleAllowedHost();
  const origin = process.env.TAILSCALE_ALLOWED_ORIGIN?.trim() ?? "";
  if (host === null || origin !== `http://${host}`) return null;
  return origin;
}

/** The TCP peer only. Forwarded headers are not part of this value. */
export function normalizeDashboardPeer(peer: string): string {
  const value = peer.trim().toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value);
  if (mapped?.[1] !== undefined && dottedIpv4(mapped[1])) {
    return mapped[1];
  }
  return value;
}

export function dashboardPeerFromConnection(remoteAddress: string | undefined): string {
  return normalizeDashboardPeer(remoteAddress ?? "");
}

export function dashboardPeerAllowed(peer: string): boolean {
  const normalized = normalizeDashboardPeer(peer);
  const mobile = tailscaleAllowedPeerIp();
  return normalized === "127.0.0.1" || normalized === "::1" || (mobile !== null && normalized === mobile);
}

export function dashboardMobilePeer(peer: string): boolean {
  const mobile = tailscaleAllowedPeerIp();
  return mobile !== null && normalizeDashboardPeer(peer) === mobile;
}

export function dashboardHostAllowed(host: string): boolean {
  const value = host.trim().toLowerCase();
  if (value.length === 0) {
    return false;
  }
  const tailscaleHost = tailscaleAllowedHost();
  if (value === `127.0.0.1:${DASHBOARD_PORT}` || value === `localhost:${DASHBOARD_PORT}` || (tailscaleHost !== null && value === tailscaleHost)) {
    return true;
  }
  const hostname = value.startsWith("[")
    ? value.slice(1, value.indexOf("]"))
    : value.replace(/:\d+$/, "");
  return hostname === "::1";
}

export function dashboardOriginAllowed(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" || url.username.length > 0 || url.password.length > 0 || url.pathname !== "/" || url.search.length > 0 || url.hash.length > 0) {
    return false;
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const tailscaleHost = tailscaleAllowedHost();
  if (tailscaleHost !== null && origin === `http://${tailscaleHost}` && hostname === tailscaleBindIp() && url.port === DASHBOARD_PORT) {
    return true;
  }
  if (hostname === "127.0.0.1" || hostname === "localhost") {
    return url.port === DASHBOARD_PORT;
  }
  return hostname === "::1" && (url.port === "" || url.port === DASHBOARD_PORT);
}

export async function handleDashboardRequest(request: DashboardRequest): Promise<DashboardResponse> {
  const peer = normalizeDashboardPeer(request.peer);
  if (!dashboardPeerAllowed(peer)) {
    return json(403, { error: "The dashboard accepts connections from this machine and one approved Tailscale device only." });
  }
  if (request.host !== undefined && !dashboardHostAllowed(request.host)) {
    return json(403, { error: "The dashboard accepts connections from this machine and one approved Tailscale device only." });
  }
  if (request.origin != null && request.origin.length > 0 && !dashboardOriginAllowed(request.origin)) {
    return json(403, { error: "The dashboard accepts connections from this machine and one approved Tailscale device only." });
  }
  if (dashboardMobilePeer(peer) && request.method !== "GET" && request.method !== "HEAD" && !mobileWritePath(request.path)) {
    return json(405, {
      error: "Mobile dashboard access is read-only. No order was sent.",
      ordersEnabled: false,
      orderAuthorized: false,
      executionAvailable: false,
      manualDemoExecutionEnabled: false,
      liveTradingEnabled: false,
    });
  }
  if (request.method === "POST" && request.path === "/api/mobile/collector/resume-request") {
    return mobileResume(request, peer);
  }
  if (request.method === "POST" && request.path === "/api/mobile/push/register") {
    return mobilePushRegister(request, peer);
  }
  if (request.method === "POST" && request.path === "/api/mobile/push/test") {
    return mobilePushTest(request, peer);
  }
  if (request.method === "GET" && request.path === "/api/trader-scanner") {
    const scan = await loadTraderScannerDashboard({
      nowMs: request.nowMs,
      env: selectPaperIexEnv(request.traderScannerEnv ?? process.env),
      search: request.search,
      allowNetwork: request.traderScannerAllowNetwork ?? request.traderScannerProvider === undefined,
      ...(request.traderScannerProvider !== undefined ? { provider: request.traderScannerProvider } : {}),
      ...(request.traderScannerTransport !== undefined ? { transport: request.traderScannerTransport } : {}),
    });
    return json(200, { ...scan, credentialSource: "paper" });
  }
  if (request.method !== "GET" && request.path === "/api/trader-scanner") {
    return json(405, { error: "The trader scanner is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false });
  }
  if (request.method === "GET" && (request.path === "/api/trader-entry" || request.path === "/api/trader-entry/watchlist")) {
    const search = new URLSearchParams(request.search);
    if (request.path === "/api/trader-entry/watchlist") search.set("mode", "watchlist");
    const entry = await loadTraderEntryDashboard({
      nowMs: request.nowMs,
      env: selectPaperIexEnv(request.traderEntryEnv ?? process.env),
      search,
      allowNetwork: request.traderEntryAllowNetwork ?? request.traderEntryProvider === undefined,
      ...(request.traderEntryProvider !== undefined ? { provider: request.traderEntryProvider } : {}),
      ...(request.traderEntryWritePath !== undefined ? { writePath: request.traderEntryWritePath } : {}),
      ...(request.traderEntryConfigPath !== undefined ? { configPath: request.traderEntryConfigPath } : {}),
      ...(request.traderEntryWatchlistPath !== undefined ? { watchlistPath: request.traderEntryWatchlistPath } : {}),
    });
    return json(200, entry);
  }
  if (request.method !== "GET" && (request.path === "/api/trader-entry" || request.path === "/api/trader-entry/watchlist")) {
    return json(405, { error: "The trader entry page is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false });
  }
  if (request.method === "GET" && request.path === "/api/trader-exit") {
    const exit = await loadTraderExitDashboard({
      nowMs: request.nowMs,
      env: request.traderExitEnv ?? process.env,
      search: request.search,
      allowNetwork: request.traderExitAllowNetwork ?? request.traderExitProvider === undefined,
      ...(request.traderExitProvider !== undefined ? { provider: request.traderExitProvider } : {}),
      ...(request.traderExitWritePath !== undefined ? { writePath: request.traderExitWritePath } : {}),
      ...(request.traderExitEntryPath !== undefined ? { entryPath: request.traderExitEntryPath } : {}),
      ...(request.traderExitConfigPath !== undefined ? { configPath: request.traderExitConfigPath } : {}),
      ...(request.traderExitPlanPath !== undefined ? { planPath: request.traderExitPlanPath } : {}),
    });
    return json(200, exit);
  }
  if (request.method !== "GET" && request.path === "/api/trader-exit") {
    return json(405, { error: "The trader exit page is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false });
  }
  if (request.method === "GET" && request.path === "/api/trader-timemachine") {
    const machine = await loadTraderTimemachineDashboard({
      nowMs: request.nowMs,
      env: selectPaperIexEnv(request.traderTimemachineEnv ?? process.env),
      search: request.search,
      allowNetwork: request.traderTimemachineAllowNetwork ?? true,
      ...(request.traderTimemachinePlanPath !== undefined ? { planPath: request.traderTimemachinePlanPath } : {}),
      ...(request.traderTimemachineWritePath !== undefined ? { writePath: request.traderTimemachineWritePath } : {}),
    });
    return json(200, machine);
  }
  if (request.method !== "GET" && request.path === "/api/trader-timemachine") {
    return json(405, { error: "The trader time machine page is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false });
  }
  if (request.method === "GET" && request.path === "/api/trader-risk") {
    const risk = loadTraderRiskDashboard({
      nowMs: request.nowMs,
      search: request.search,
      ...(request.traderRiskOrdersPath !== undefined ? { ordersPath: request.traderRiskOrdersPath } : {}),
      ...(request.traderRiskConfigPath !== undefined ? { configPath: request.traderRiskConfigPath } : {}),
      ...(request.traderRiskPortfolioPath !== undefined ? { portfolioPath: request.traderRiskPortfolioPath } : {}),
      ...(request.traderRiskPricesPath !== undefined ? { pricesPath: request.traderRiskPricesPath } : {}),
      ...(request.traderRiskStatePath !== undefined ? { statePath: request.traderRiskStatePath } : {}),
      ...(request.traderRiskPath !== undefined ? { riskPath: request.traderRiskPath } : {}),
    });
    return json(200, risk);
  }
  if (request.method !== "GET" && request.path === "/api/trader-risk") {
    return json(405, { error: "The trader risk page is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false });
  }
  if (request.method === "GET" && request.path === "/api/trader-integration") {
    const integration = loadTraderIntegrationDashboard({
      ...(request.traderIntegrationWorkDir !== undefined ? { workDir: request.traderIntegrationWorkDir } : {}),
      ...(request.traderIntegrationPath !== undefined ? { integrationPath: request.traderIntegrationPath } : {}),
    });
    return json(200, integration);
  }
  if (request.method !== "GET" && request.path === "/api/trader-integration") {
    return json(405, { error: "The trader integration page is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false });
  }
  if (request.method === "GET" && request.path === "/api/trader-papersim") {
    const papersim = loadTraderPaperSimDashboard({
      ...(request.traderPaperSimStatePath !== undefined ? { statePath: request.traderPaperSimStatePath } : {}),
    });
    return json(200, papersim);
  }
  if (request.method !== "GET" && request.path === "/api/trader-papersim") {
    return json(405, { error: "The trader PaperSim page is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false, orderAuthorized: false });
  }
  if (request.method === "GET" && request.path === "/api/trader-paperbroker") {
    const paperbroker = loadTraderPaperBrokerDashboard({
      ...(request.traderPaperBrokerStatePath !== undefined ? { statePath: request.traderPaperBrokerStatePath } : {}),
    });
    return json(200, paperbroker);
  }
  if (request.method !== "GET" && request.path === "/api/trader-paperbroker") {
    return json(405, { error: "The trader PaperBroker page is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false, orderAuthorized: false, submissionEnabled: false });
  }
  if (request.method === "GET" && request.path === "/api/trader-papervalidation") {
    const papervalidation = loadTraderPaperValidationDashboard({
      ...(request.traderPaperValidationStatePath !== undefined ? { statePath: request.traderPaperValidationStatePath } : {}),
    });
    return json(200, papervalidation);
  }
  if (request.method !== "GET" && request.path === "/api/trader-papervalidation") {
    return json(405, { error: "The trader PaperValidation page is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false, orderAuthorized: false, submissionEnabled: false });
  }
  if (request.method === "GET" && request.path === "/api/trader-paperreadiness") {
    const paperreadiness = loadTraderPaperReadinessDashboard({
      ...(request.traderPaperReadinessStatePath !== undefined ? { statePath: request.traderPaperReadinessStatePath } : {}),
    });
    return json(200, paperreadiness);
  }
  if (request.method !== "GET" && request.path === "/api/trader-paperreadiness") {
    return json(405, { error: "The trader PaperReadiness page is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false, orderAuthorized: false, submissionEnabled: false });
  }
  if (request.method === "GET" && request.path === "/api/trader-paperbudget") {
    const paperbudget = loadTraderPaperBudgetDashboard({
      ...(request.traderPaperBudgetStatePath !== undefined ? { statePath: request.traderPaperBudgetStatePath } : {}),
      ...(request.traderPaperBudgetConfigPath !== undefined ? { configPath: request.traderPaperBudgetConfigPath } : {}),
    });
    return json(200, paperbudget);
  }
  if (request.method !== "GET" && request.path === "/api/trader-paperbudget") {
    return json(405, { error: "The trader PaperBudget page is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false, orderAuthorized: false, submissionEnabled: false });
  }
  if (request.method === "GET" && request.path === "/api/trader-market-monitor") {
    const monitor = loadTraderMarketMonitorDashboard({
      nowMs: request.nowMs,
      ...(request.traderMarketMonitorStatePath !== undefined ? { statePath: request.traderMarketMonitorStatePath } : {}),
      ...(request.traderMarketMonitorLockPath !== undefined ? { lockPath: request.traderMarketMonitorLockPath } : {}),
      ...(request.traderObservationStatePath !== undefined ? { observationStatePath: request.traderObservationStatePath } : {}),
      ...(request.traderObservationHistoryPath !== undefined ? { observationHistoryPath: request.traderObservationHistoryPath } : {}),
      ...(request.traderObservationEventsPath !== undefined ? { observationEventsPath: request.traderObservationEventsPath } : {}),
    });
    return json(200, monitor);
  }
  if (request.method !== "GET" && request.path === "/api/trader-market-monitor") {
    return json(405, { error: "The trader market monitor page is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false, orderAuthorized: false, submissionEnabled: false });
  }
  if (request.method === "GET" && request.path === "/api/trader-observation") {
    const observation = loadTraderObservationDashboard({
      ...(request.traderObservationStatePath !== undefined ? { statePath: request.traderObservationStatePath } : {}),
      ...(request.traderObservationHistoryPath !== undefined ? { historyPath: request.traderObservationHistoryPath } : {}),
      ...(request.traderObservationEventsPath !== undefined ? { eventsPath: request.traderObservationEventsPath } : {}),
    });
    return json(200, observation);
  }
  if (request.method !== "GET" && request.path === "/api/trader-observation") {
    return json(405, { error: "The trader observation page is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false, orderAuthorized: false, submissionEnabled: false });
  }
  if (request.method === "GET" && request.path === "/api/trader-market-monitor/chart") {
    const chart = await loadTraderMonitorChart({
      symbol: request.search.get("symbol") ?? "AAPL",
      interval: request.search.get("interval") ?? "5m",
      nowMs: request.nowMs,
      env: selectPaperIexEnv(request.traderEntryEnv ?? process.env),
      allowNetwork: request.traderMarketMonitorChartAllowNetwork ?? request.traderEntryProvider === undefined,
      ...(request.traderMarketMonitorChartCacheDir !== undefined ? { cacheDir: request.traderMarketMonitorChartCacheDir } : {}),
      ...(request.traderEntryProvider !== undefined ? { provider: request.traderEntryProvider } : {}),
      ...(request.traderMarketMonitorChartBars !== undefined ? { fixtureBars: request.traderMarketMonitorChartBars } : {}),
    });
    return json(200, chart);
  }
  if (request.method !== "GET" && request.path === "/api/trader-market-monitor/chart") {
    return json(405, { error: "The trader monitoring chart is read-only. No order was sent.", ordersEnabled: false, executionAvailable: false, liveTrading: false, orderAuthorized: false, submissionEnabled: false });
  }
  if (request.path.startsWith("/api/stocks")) {
    const stock = await handleStockDashboardRoute({
      method: request.method,
      path: request.path,
      search: request.search,
      nowMs: request.nowMs,
      ...(request.stockDashboard !== undefined ? { stockDashboard: request.stockDashboard } : {}),
    });
    return json(stock.status, stock.body);
  }
  const symbol = request.search.get("symbol") ?? "EURUSD";
  if (request.path.startsWith("/api/") && symbol !== "EURUSD") {
    return json(400, { error: "EURUSD is the only symbol with native candles. No prices were estimated." });
  }
  try {
    if (request.method === "GET" && request.path === "/api/demo-signal") {
      return json(200, readDemoSignalPanel(request.demoCandleStorePath ?? DEFAULT_DEMO_CANDLE_STORE_PATH, request.nowMs));
    }
    if (request.method !== "GET" && request.path === "/api/demo-signal") {
      return json(405, { error: "The DEMO signal page is read-only. No order was sent.", ordersEnabled: false });
    }
    if (request.method === "GET" && request.path === "/api/oanda-signal") {
      const ledgerPath = request.oandaLedgerPath ?? OANDA_PRACTICE_LEDGER_RELATIVE_PATH;
      return json(200, readOandaSignalReport(ledgerPath, request.nowMs, new Date(request.nowMs).toISOString()));
    }
    if (request.method !== "GET" && request.path === "/api/oanda-signal") {
      return json(405, { error: "The OANDA signal report is read-only. No order was sent.", ordersEnabled: false, orderAuthorized: false, executionAvailable: false, liveTradingEnabled: false });
    }
    if (request.method === "GET" && request.path === "/api/oanda-readiness") {
      const ledgerPath = request.oandaLedgerPath ?? OANDA_PRACTICE_LEDGER_RELATIVE_PATH;
      const halt = request.practiceHalt !== undefined ? request.practiceHalt : readEmergencyHalt(DEFAULT_DEMO_DATABASE_PATH);
      const loaded = await loadPracticeReadinessDashboard({
        env: request.practiceEnv ?? process.env,
        transport: request.practiceTransport ?? createDefaultPracticeReadTransport(),
        nowMs: request.nowMs,
        halt,
        ledgerPath,
        ...(request.practiceSleep !== undefined ? { sleep: request.practiceSleep } : {}),
        clock: request.practiceClock ?? (request.practiceTransport !== undefined ? () => request.nowMs : () => Date.now()),
      });
      return json(200, buildPracticeReadinessReport({
        generatedAtUtc: new Date(request.nowMs).toISOString(),
        signal: loaded.signal,
        readiness: loaded.readiness,
        stopLossPrice: null,
        takeProfitPrice: null,
        riskPercent: null,
        idempotencyKey: null,
        existingIntentKeys: [],
        transactionRetrieval: loaded.transactionRetrieval,
        readers: loaded.readers,
        environment: loaded.environment,
        providerReason: loaded.providerReason,
        h1Candles: loaded.h1Candles,
        h1CandleReasons: loaded.h1CandleReasons,
      }));
    }
    if (request.method !== "GET" && request.path === "/api/oanda-readiness") {
      return json(405, { error: "The OANDA readiness report is read-only. No order was sent.", ordersEnabled: false, orderAuthorized: false, executionAvailable: false, liveTrading: false, signalEligible: false, executableOrder: false });
    }
    if (request.method === "POST" && (request.path === "/api/order" || request.path === "/api/demo/submit" || request.path === "/api/submit")) {
      return json(403, { error: "Order submission is not available. No order was sent.", ordersEnabled: false, liveModeAvailable: false });
    }
    if (request.method === "GET" && request.path === "/api/operations") {
      return json(200, await readOperationalOverview({
        nowMs: request.nowMs,
        ...(request.demoCandleStorePath !== undefined ? { storePath: request.demoCandleStorePath } : {}),
        ...(request.operationsOutputRoot !== undefined ? { outputRoot: request.operationsOutputRoot } : {}),
        ...(request.riskLimits !== undefined ? { riskLimits: request.riskLimits } : {}),
        ...(request.operationsCollectors !== undefined ? { collectors: request.operationsCollectors } : {}),
        ...(request.operationsTask !== undefined ? { task: request.operationsTask } : {}),
      }));
    }
    if (request.method !== "GET" && request.path === "/api/operations") {
      return json(405, { error: "The operations overview is read-only. No order was sent.", ordersEnabled: false, orderAuthorized: false, executionAvailable: false, manualDemoExecutionEnabled: false, liveTradingEnabled: false });
    }
    if (request.method === "GET" && request.path === "/api/overview") {
      return json(200, await overview(request, authorized(request.token, request.authorization)));
    }
    if (request.method === "GET" && request.path === "/api/settings") {
      return json(200, await settings(request.nowMs));
    }
    if (request.method === "GET" && request.path === "/api/performance") {
      return json(200, performance());
    }
    if (request.method === "GET" && request.path === "/api/decisions") {
      if (!authorized(request.token, request.authorization)) {
        return json(403, { error: "Decision history requires the local DASHBOARD_TOKEN. No order was sent." });
      }
      return json(200, { decisions: (request.store?.listRecentDecisions(10) ?? []).map(publicDecision) });
    }
    if (request.method === "GET" && request.path === "/api/risk") {
      if (request.search.get("chatId") !== null && !authorized(request.token, request.authorization)) {
        return json(403, { error: "User risk status requires the local DASHBOARD_TOKEN. No order was sent." });
      }
      return json(200, risk(request));
    }
    if (request.method === "GET" && request.path === "/api/analysis") {
      return json(200, analysis(request.search.get("timeframe") ?? "H1", request.nowMs));
    }
    if (request.method === "GET" && request.path === "/api/candles") {
      return json(200, candles(request.search.get("timeframe") ?? "H1", request.search.get("limit"), request.nowMs));
    }
    if (request.method === "POST" && request.path === "/api/decision") {
      if (!authorized(request.token, request.authorization)) {
        return json(403, { error: "A dashboard assessment requires the local DASHBOARD_TOKEN. No order was sent." });
      }
      const record = await runDecision({
        symbol: "EURUSD",
        nowMs: request.nowMs,
        ...(request.store !== undefined ? { store: request.store } : {}),
        ...(request.provider !== undefined ? { provider: request.provider } : {}),
        ...(request.budget !== undefined ? { budget: request.budget } : {}),
        ...(request.riskLimits !== undefined ? { riskLimits: request.riskLimits } : {}),
      });
      return json(200, { decision: publicDecision(record) });
    }
    return json(404, { error: "That dashboard route does not exist." });
  } catch (error: unknown) {
    return json(400, { error: publicError(error) });
  }
}

async function overview(request: DashboardRequest, includeDecision: boolean) {
  const provider = createLiveQuoteProvider();
  const quote = await provider.quote("EURUSD", request.nowMs);
  const latest = includeDecision ? request.store?.listRecentDecisions(1)[0] : undefined;
  const catalog = loadPerformanceCatalog();
  const latestCandle = latestClosedCandle(request.nowMs);
  return {
    platform: "shadow",
    ordersEnabled: false,
    symbol: "EURUSD",
    dataMode: "HISTORICAL",
    dataSource: latestCandle.source,
    lastCandleTimeMs: latestCandle.timeMs,
    liveQuote: publicQuote(provider.configured, provider.name, quote),
    performanceRows: catalog?.rows.length ?? 0,
    decisionAccess: includeDecision ? "authorized" : "locked",
    latestDecision: latest === undefined ? null : publicDecision(latest),
  };
}

function publicQuote(configured: boolean, name: string, quote: Awaited<ReturnType<ReturnType<typeof createLiveQuoteProvider>["quote"]>>) {
  if (!quote.ok) {
    return {
      configured,
      name,
      status: quote.code,
      bid: null,
      ask: null,
      spreadPips: null,
      quotedAtMs: null,
    };
  }
  return {
    configured,
    name,
    status: "accepted",
    bid: quote.quote.bid,
    ask: quote.quote.ask,
    spreadPips: quote.quote.spreadPips,
    quotedAtMs: quote.quote.quotedAtMs,
  };
}

async function settings(nowMs: number) {
  const ai = configuredAi();
  const quotes = createLiveQuoteProvider();
  const quote = await quotes.quote("EURUSD", nowMs);
  return {
    symbol: "EURUSD",
    timeframes: ["M5", "M15", "M30", "H1", "H4", "D1"],
    dataMode: "HISTORICAL",
    liveQuoteConfigured: quotes.configured,
    liveQuoteStatus: quote.ok ? "accepted" : quote.code,
    aiConfigured: ai.configured,
    aiModel: ai.model,
    dashboardPostsRequireToken: true,
    tokenStorage: "session",
    secretsIncluded: false,
  };
}

function configuredAi(): { configured: boolean; model: string | null } {
  try {
    const ai = readAiConfig(process.env);
    return { configured: ai !== null, model: ai?.model ?? null };
  } catch {
    return { configured: false, model: null };
  }
}

function performance() {
  const catalog = loadPerformanceCatalog();
  if (catalog === null) {
    return { available: false, disclaimer: "No verified Phase 8 catalog is available.", rows: [] };
  }
  return { available: true, disclaimer: catalog.disclaimer, rows: catalog.rows };
}

function risk(request: DashboardRequest) {
  const chatRaw = request.search.get("chatId");
  const limits = request.riskLimits ?? DEFAULT_RISK_LIMITS;
  const base = {
    maxRiskPercent: limits.maxRiskPercent,
    maxLots: limits.maxLots,
    maxDailyLoss: limits.maxDailyLoss,
    brokerPnl: "NOT VERIFIED",
    accountEquity: "NOT VERIFIED",
    source: "User-reported losses are not broker P/L.",
    killSwitch: "The kill switch tracks user-reported losses for one chat. It is not a broker equity stop.",
  };
  if (chatRaw === null || request.store === undefined) {
    return { ...base, chat: null };
  }
  if (!/^\d+$/.test(chatRaw)) {
    throw new Error("chatId must be a positive integer.");
  }
  const status = getDailyLossStatus(request.store, Number(chatRaw), limits.maxDailyLoss, request.nowMs);
  return {
    ...base,
    chat: {
      totalLoss: status.totalLoss,
      killed: status.killed,
      label: "user-reported",
    },
  };
}

function analysis(timeframeRaw: string, nowMs: number) {
  if (!isNativeAnalysisTimeframe(timeframeRaw)) {
    throw new Error("Timeframe must be M5, M15, M30, H1, H4, or D1.");
  }
  const section = analyzeTimeframe(timeframeRaw, {
    root: eurusdDatasetRoot(),
    asOfMs: nowMs,
    lookbackBars: 400,
    cache: null,
  });
  if (section.status !== "ok") {
    return { timeframe: timeframeRaw, dataMode: "HISTORICAL", available: false, reason: section.reason };
  }
  return {
    timeframe: timeframeRaw,
    dataMode: "HISTORICAL",
    available: true,
    candleOpenMs: section.candleOpenMs,
    candleCloseMs: section.candleCloseMs,
    close: section.close,
    trend: section.trend.classification,
    indicators: section.indicators,
    structure: section.structure.state,
    warnings: section.warnings,
    support: section.zones.support.map(zone),
    resistance: section.zones.resistance.map(zone),
  };
}

function candles(timeframeRaw: string, limitRaw: string | null, nowMs: number) {
  if (!isNativeAnalysisTimeframe(timeframeRaw)) {
    throw new Error("Timeframe must be M5, M15, M30, H1, H4, or D1.");
  }
  const limit = limitRaw === null ? 120 : Number(limitRaw);
  if (!Number.isInteger(limit) || limit < 20 || limit > 400) {
    throw new Error("Candle limit must be an integer from 20 to 400.");
  }
  const read = readClosedNativeCandles(timeframeRaw as NativeAnalysisTimeframe, {
    root: eurusdDatasetRoot(),
    lookbackBars: limit,
    asOfMs: nowMs,
    cache: null,
  });
  if (read.status !== "ok") {
    return { available: false, dataMode: "HISTORICAL", reason: read.reason, candles: [] };
  }
  const bars = read.candles.slice(-limit);
  const closes = bars.map((bar) => bar.close);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  const rsi14 = rsi(closes, 14);
  const macdPoints = macd(closes, 12, 26, 9);
  return {
    available: true,
    dataMode: "HISTORICAL",
    source: "Dukascopy native bid CSV. Not a live feed. Not the DEMO strategy series.",
    timeframe: timeframeRaw,
    candles: bars.map((bar, index) => ({
      timeMs: bar.timeMs,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      ema20: ema20[index],
      ema50: ema50[index],
      ema200: ema200[index],
      rsi14: rsi14[index],
      macd: macdPoints[index]?.macd ?? null,
      signal: macdPoints[index]?.signal ?? null,
    })),
  };
}

function zone(item: { lower: number; upper: number; strength: string }) {
  return { lower: item.lower, upper: item.upper, strength: item.strength };
}

function publicDecision(record: DecisionRecord) {
  const ids = (polarity: string) => record.evidence.filter((item) => item.polarity === polarity).map((item) => item.id);
  return {
    id: record.id,
    symbol: record.symbol,
    createdAtMs: record.createdAtMs,
    tradingClassification: record.finalClassification,
    tradingLabel: record.finalLabel,
    researchClassification: record.research.classification,
    researchLabel: record.research.label,
    researchReason: record.research.reason,
    actionable: record.actionable,
    waitReasons: record.waitReasons,
    liveQuote: record.liveQuote.status,
    levels: record.quotePlan.reason,
    risk: record.risk.status,
    riskDetail: record.risk.detail,
    killSwitch: record.risk.killSwitch,
    ai: record.ai.status,
    aiDetail: record.ai.status === "accepted" ? record.ai.assessment.assessmentSummary : record.ai.reason,
    evidenceIds: record.evidence.map((item) => item.id),
    bullish: ids("bullish"),
    bearish: ids("bearish"),
    warnings: ids("warning"),
  };
}

function mobileWritePath(path: string): boolean {
  return path === "/api/mobile/collector/resume-request" || path === "/api/mobile/push/register" || path === "/api/mobile/push/test";
}

function mobilePushRegister(request: DashboardRequest, peer: string): DashboardResponse {
  const flags = { ordersEnabled: false as const, orderAuthorized: false as const, executionAvailable: false as const, manualDemoExecutionEnabled: false as const, liveTradingEnabled: false as const };
  if (!mobilePeerAccepted(request, peer)) return json(403, { error: "The push registration was rejected.", push: "NOT_CONFIGURED", ...flags });
  let parsed: { token?: unknown };
  try {
    parsed = JSON.parse(request.body ?? "") as { token?: unknown };
  } catch {
    return json(400, { error: "Invalid notification payload.", push: "NOT_CONFIGURED", ...flags });
  }
  if (typeof parsed.token !== "string") return json(400, { error: "Invalid notification payload.", push: "NOT_CONFIGURED", ...flags });
  const saved = registerDevice(request.operationsOutputRoot ?? DEMO_COLLECTION_OUTPUT_ROOT, parsed.token, request.nowMs);
  if (!saved.ok) return json(400, { error: "Invalid notification payload.", push: "NOT_CONFIGURED", reason: saved.reason, ...flags });
  const transport = request.pushTransport ?? createPushTransport(process.env);
  return json(200, { push: transport.status(), tokenRef: saved.tokenRef, sent: false, ...flags });
}

async function mobilePushTest(request: DashboardRequest, peer: string): Promise<DashboardResponse> {
  const flags = { ordersEnabled: false as const, orderAuthorized: false as const, executionAvailable: false as const, manualDemoExecutionEnabled: false as const, liveTradingEnabled: false as const };
  if (!mobilePeerAccepted(request, peer)) return json(403, { error: "The test notification was rejected.", push: "NOT_CONFIGURED", sent: false, ...flags });
  if (process.env.TRADEXA_PUSH_TEST !== "true") return json(409, { push: "NOT_CONFIGURED", sent: false, reason: "test_push_disabled", ...flags });
  const transport = request.pushTransport ?? createPushTransport(process.env);
  if (transport.status() !== "CONFIGURED") return json(409, { push: "NOT_CONFIGURED", sent: false, reason: "firebase_credentials_missing", ...flags });
  let token = "";
  try {
    const parsed = JSON.parse(request.body ?? "") as { token?: unknown };
    token = typeof parsed.token === "string" ? parsed.token : "";
  } catch {
    token = "";
  }
  const result = await deliverTestNotification({ testEnabled: true, transport, token });
  if (result.status !== "sent") return json(400, { push: "NOT_CONFIGURED", sent: false, reason: result.reason, ...flags });
  return json(200, { push: "CONFIGURED", sent: true, messageName: result.messageName, ...flags });
}

function mobilePeerAccepted(request: DashboardRequest, peer: string): boolean {
  const host = tailscaleAllowedHost();
  const origin = tailscaleAllowedOrigin();
  return dashboardMobilePeer(peer) && host !== null && origin !== null && request.host === host && request.origin === origin && authorized(request.token, request.authorization);
}

function mobileResume(request: DashboardRequest, peer: string): DashboardResponse {
  const flags = { ordersEnabled: false as const, orderAuthorized: false as const, executionAvailable: false as const, manualDemoExecutionEnabled: false as const, liveTradingEnabled: false as const };
  const host = tailscaleAllowedHost();
  const origin = tailscaleAllowedOrigin();
  if (!dashboardMobilePeer(peer) || host === null || origin === null || request.host !== host || request.origin !== origin) {
    return json(403, { error: "The resume request was rejected.", ...flags });
  }
  if (!authorized(request.token, request.authorization)) {
    return json(403, { error: "A collector resume requires the local DASHBOARD_TOKEN. No collector was started.", ...flags });
  }
  const outputRoot = request.operationsOutputRoot ?? DEMO_COLLECTION_OUTPUT_ROOT;
  const storePath = request.demoCandleStorePath ?? DEFAULT_DEMO_CANDLE_STORE_PATH;
  const sightings = request.resumeCollectors?.() ?? queryCollectorSightings();
  const view = observeCollectorControl({
    nowMs: request.nowMs,
    outputRoot,
    storePath,
    sightings,
    health: "DATA_UNAVAILABLE",
    runId: null,
    heartbeatAt: null,
    h1EpochId: null,
    h4EpochId: null,
    h1AcceptedAt: null,
    h4AcceptedAt: null,
    continuityStatus: null,
  });
  if (view.disabledReason !== null && view.request?.state !== "pending") {
    return json(409, { error: view.disabledReason, state: view.state, ...flags });
  }
  const submitted = submitResumeRequest(outputRoot, {
    nowMs: request.nowMs,
    expectedRunId: null,
    observedCollectorStatus: view.state,
  });
  if (!submitted.ok) {
    return json(409, { error: submitted.reason, ...flags });
  }
  return json(202, {
    message: submitted.message,
    requestId: submitted.request.requestId,
    state: "REQUEST_SUBMITTED",
    idempotent: submitted.idempotent,
    ...flags,
  });
}

function authorized(token: string | null, header: string | null): boolean {
  if (token === null || token.length === 0 || header === null || !header.startsWith("Bearer ")) {
    return false;
  }
  const presented = header.slice("Bearer ".length);
  if (presented.length === 0) {
    return false;
  }
  const actual = createHash("sha256").update(presented).digest();
  const expected = createHash("sha256").update(token).digest();
  return timingSafeEqual(actual, expected);
}

function dottedIpv4(value: string): boolean {
  const parts = value.split(".");
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && String(Number(part)) === part && Number(part) <= 255);
}

function latestClosedCandle(nowMs: number): { source: string; timeMs: number | null } {
  try {
    const body = candles("H1", "20", nowMs);
    const source = "source" in body && typeof body.source === "string"
      ? body.source
      : "Dukascopy native bid CSV. Not a live feed.";
    const last = body.candles[body.candles.length - 1];
    return { source, timeMs: last === undefined ? null : last.timeMs };
  } catch {
    return { source: "Dukascopy native bid CSV. Not a live feed.", timeMs: null };
  }
}

const SAFE_ERRORS = [
  "Timeframe must be M5, M15, M30, H1, H4, or D1.",
  "Candle limit must be an integer from 20 to 400.",
  "chatId must be a positive integer.",
];

function publicError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (SAFE_ERRORS.includes(message)) {
    return message;
  }
  return "The dashboard request failed. No order was sent.";
}

function json(status: number, body: unknown): DashboardResponse {
  return { status, contentType: "application/json; charset=utf-8", body: JSON.stringify(body) };
}
