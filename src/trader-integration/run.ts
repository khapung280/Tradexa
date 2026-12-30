import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, requireBudget, requireMaxLoss } from "../trader-budget/config.js";
import { applyPaperBudgetToBudgetConfig, paperSymbolAllowed } from "../trader-budget/paperApply.js";
import { inspectPaperBudgetConfig } from "../trader-budget/paperConfig.js";
import { asNumber } from "../trader-budget/money.js";
import { writeOrders } from "../trader-budget/persist.js";
import { freshPrice } from "../trader-budget/prices.js";
import { bracketOrder, sizeTrade } from "../trader-budget/sizeTrade.js";
import { TraderBudgetError } from "../trader-budget/errors.js";
import { checkTraderEntry } from "../trader-entry/check.js";
import { atomicWriteJson } from "../trader-entry/persist.js";
import { createOfflineTraderEntryProvider } from "../trader-entry/provider/offline.js";
import { selectTraderEntryProvider } from "../trader-entry/provider/select.js";
import type { TraderEntryChartProvider } from "../trader-entry/provider/contract.js";
import { isoUtc, newYorkStamp, parseNow } from "../trader-entry/time.js";
import { TraderEntryError } from "../trader-entry/errors.js";
import { buildTraderExitPlan } from "../trader-exit/plan.js";
import { TraderExitError } from "../trader-exit/errors.js";
import { selectPaperIexEnv } from "../trader-alpaca-auth/run.js";
import { assessFromFiles } from "../trader-risk/run.js";
import { TraderRiskError } from "../trader-risk/errors.js";
import { fingerprint as riskFingerprint } from "../trader-risk/fingerprint.js";
import {
  historicalRiskLimitation,
  resolveRiskInputMode,
  riskInputPaths,
  writeHistoricalRiskPrices,
  writeLiveRiskInputs,
  type RiskInputMode,
} from "../trader-risk/inputs.js";
import type { PaperBrokerHttpTransport } from "../trader-paperbroker/types.js";
import { createFixtureTraderScannerProvider } from "../trader-scanner/provider/fixture.js";
import { selectTraderScannerProvider } from "../trader-scanner/provider/select.js";
import type { TraderScannerDataProvider } from "../trader-scanner/provider/contract.js";
import { runTraderScanner } from "../trader-scanner/scan.js";
import type { TraderScannerCandle, TraderScannerResult, TraderScannerScan } from "../trader-scanner/types.js";
import { loadTimemachineChart } from "../trader-timemachine/fetch.js";
import { loadPlan } from "../trader-timemachine/plan.js";
import { writeTimemachineDocument } from "../trader-timemachine/persist.js";
import { runTimemachine } from "../trader-timemachine/run.js";
import { TraderTimemachineError } from "../trader-timemachine/errors.js";
import type { ParsedChart } from "../trader-timemachine/bars.js";
import { TraderIntegrationError } from "./errors.js";
import { planFingerprint } from "./fingerprint.js";
import { integrationPaths, type IntegrationPaths } from "./paths.js";
import { readIntegrationDocument, readJsonFile, writeIntegrationDocument } from "./persist.js";
import { entrySetupFromScanner, SCANNER_ADAPTER_NOTE } from "./scannerAdapter.js";
import {
  INTEGRATION_NOTE,
  PIPELINE_STAGES,
  type CandidateRecord,
  type IntegrationDocument,
  type PipelineStageName,
  type StageRecord,
} from "./types.js";
import { bindSavedVerdicts } from "./verify.js";

export type IntegrationRequest = {
  readonly workDir?: string;
  readonly nowText?: string | null;
  readonly nowMs?: number;
  readonly symbol?: string | null;
  readonly write?: boolean;
  readonly resume?: boolean;
  readonly allowNetwork?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly scannerProvider?: TraderScannerDataProvider;
  readonly entryProvider?: TraderEntryChartProvider;
  readonly timemachineChart?: ParsedChart;
  readonly scannerFixturePath?: string | null;
  readonly entryOfflinePath?: string | null;
  readonly timemachineOfflinePath?: string | null;
  readonly stop?: string | null;
  readonly target?: string | null;
  readonly inputMode?: RiskInputMode;
  readonly paperTransport?: PaperBrokerHttpTransport;
  readonly paths?: Partial<IntegrationPaths>;
};

export async function runTraderIntegration(input: IntegrationRequest = {}): Promise<IntegrationDocument> {
  const request: IntegrationRequest = {
    ...input,
    env: selectPaperIexEnv(input.env ?? process.env),
  };
  const workDir = request.workDir ?? "trader";
  const paths = integrationPaths(workDir, request.paths);
  mkdirSync(workDir, { recursive: true });
  const nowMs = request.nowMs ?? parseNow(request.nowText);
  const stamp = newYorkStamp(nowMs);
  if (stamp === null) throw new TraderIntegrationError("Could not read the New York clock.");
  const write = request.write !== false;
  const prior = request.resume === true ? readIntegrationDocument(paths.integration) : null;
  if (prior?.status === "incomplete" && write) {
    writeIntegrationDocument(paths.integration, { ...prior, status: "incomplete", reason: "restarting an incomplete workflow; incomplete is not success" });
  }

  if (!existsSync(paths.config)) {
    return finish({
      paths, nowMs, stamp, write, status: "failed",
      reason: `no config at ${paths.config}`,
      candidates: [],
    });
  }
  try {
    readJsonFile(paths.config, "config");
  } catch (error) {
    return finish({
      paths, nowMs, stamp, write, status: "failed",
      reason: messageOf(error),
      candidates: [],
    });
  }

  let scannerProvider = request.scannerProvider;
  if (scannerProvider === undefined && request.scannerFixturePath) {
    try {
      scannerProvider = fixtureScanner(request.scannerFixturePath);
    } catch (error) {
      return finish({
        paths, nowMs, stamp, write, status: "failed",
        reason: messageOf(error),
        candidates: [failedCandidate(request.symbol ?? null, stamp.dateKey, "scanner", messageOf(error))],
      });
    }
  }
  if (scannerProvider === undefined) {
    scannerProvider = selectTraderScannerProvider({
      env: request.env ?? process.env,
      allowNetwork: request.allowNetwork ?? false,
    });
  }

  let scan: TraderScannerScan;
  try {
    scan = await runTraderScanner({
      provider: scannerProvider,
      nowMs,
      symbol: request.symbol ?? null,
    });
  } catch (error) {
    return finish({
      paths, nowMs, stamp, write, status: "failed",
      reason: messageOf(error),
      candidates: [failedCandidate(request.symbol ?? null, stamp.dateKey, "scanner", messageOf(error))],
    });
  }
  if (write) {
    atomicWriteJson(join(workDir, "scanner.json"), {
      created_by: "trader-integration",
      adapter: SCANNER_ADAPTER_NOTE,
      scan,
    });
  }
  if (!scan.providerAvailable) {
    return finish({
      paths, nowMs, stamp, write, status: "failed",
      reason: scan.providerReason ?? "scanner provider unavailable. No market data was invented.",
      candidates: [failedCandidate(request.symbol ?? null, stamp.dateKey, "scanner", scan.providerReason ?? "scanner provider unavailable")],
    });
  }
  if (scan.scanStatus === "DATA_UNAVAILABLE" || scan.symbolsScanned === 0) {
    const reason = scan.issues[0]?.detail ?? "scanner data is stale, incomplete, or unavailable. No candle was invented.";
    return finish({
      paths, nowMs, stamp, write, status: "failed",
      reason,
      candidates: [failedCandidate(request.symbol ?? null, stamp.dateKey, "scanner", reason, scan.latestCompletedCandleUtc, scan.freshness)],
    });
  }

  const bullish = uniqueBullish(scan.results, request.symbol ?? null);
  if (bullish.length === 0) {
    const reason = scan.scanStatus === "NO_SETUP_FOUND" || scan.results.length === 0
      ? "no scanner setup. Entry was not considered."
      : "no bullish scanner setup. Downstream stages are long-only.";
    return finish({
      paths, nowMs, stamp, write, status: "failed", reason,
      candidates: [failedCandidate(request.symbol ?? null, stamp.dateKey, "scanner", reason, scan.latestCompletedCandleUtc, scan.freshness)],
    });
  }

  const candidates: CandidateRecord[] = [];
  for (const setup of bullish) {
    const candidate = await runCandidate({
      setup,
      scanFreshness: scan.freshness,
      scanTime: scan.latestCompletedCandleUtc,
      paths,
      nowMs,
      date: stamp.dateKey,
      write,
      request,
      prior,
    });
    candidates.push(candidate);
    if (write) {
      writeIntegrationDocument(paths.integration, snapshot({
        paths, nowMs, stamp, status: "incomplete",
        reason: "workflow in progress; incomplete is not success",
        candidates,
      }));
    }
  }
  const failed = candidates.find((item) => item.status !== "passed");
  return finish({
    paths, nowMs, stamp, write,
    status: failed === undefined ? "passed" : failed.status,
    reason: failed?.reason ?? null,
    candidates,
  });
}

async function runCandidate(input: {
  readonly setup: TraderScannerResult;
  readonly scanFreshness: string;
  readonly scanTime: string | null;
  readonly paths: IntegrationPaths;
  readonly nowMs: number;
  readonly date: string;
  readonly write: boolean;
  readonly request: IntegrationRequest;
  readonly prior: IntegrationDocument | null;
}): Promise<CandidateRecord> {
  const stages: StageRecord[] = [];
  const symbol = input.setup.symbol;
  const adapted = entrySetupFromScanner(input.setup);
  if (adapted === null) {
    return stop(stages, symbol, input.date, "scanner", "scanner match is not bullish; Entry was not considered");
  }
  stages.push(stage({
    name: "scanner",
    status: "passed",
    inputFile: input.request.scannerFixturePath ?? "scanner provider",
    inputModule: "trader-scanner",
    outputFile: join(input.paths.workDir, "scanner.json"),
    outputModule: "trader-entry",
    symbol,
    date: input.date,
    dataTimestamp: input.scanTime,
    freshness: input.scanFreshness,
    fingerprint: null,
    reason: `${input.setup.setupType} ${input.setup.direction}; adapter setup ${adapted}`,
  }));
  persistProgress(input, stages, symbol, null, null);

  let entryProvider: TraderEntryChartProvider;
  try {
    entryProvider = resolveEntryProvider(input.request);
  } catch (error) {
    return stop(stages, symbol, input.date, "entry", messageOf(error));
  }
  let entry;
  try {
    entry = await checkTraderEntry({
      symbol,
      provider: entryProvider,
      nowMs: input.nowMs,
      setup: adapted,
      interval: "5m",
      write: input.write,
      writePath: input.paths.entry,
      configPath: input.paths.config,
    });
  } catch (error) {
    return stop(stages, symbol, input.date, "entry", messageOf(error));
  }
  if (entry.result.status !== "triggered" || entry.result.trigger === null) {
    return stop(stages, symbol, input.date, "entry", entry.result.reason || `entry status ${entry.result.status}, not triggered`);
  }
  if (entry.result.date !== input.date) {
    return stop(stages, symbol, input.date, "entry", `entry date ${entry.result.date} is not the New York trading date ${input.date}`);
  }
  stages.push(stage({
    name: "entry",
    status: "passed",
    inputFile: input.request.entryOfflinePath ?? "entry provider",
    inputModule: "trader-scanner",
    outputFile: input.paths.entry,
    outputModule: "trader-exit",
    symbol,
    date: entry.result.date,
    dataTimestamp: entry.result.dataTime,
    freshness: entry.result.displayStatus,
    fingerprint: null,
    reason: entry.result.reason,
  }));
  persistProgress(input, stages, symbol, null, null);

  let plan;
  try {
    const built = await buildTraderExitPlan({
      fromPath: input.paths.entry,
      symbol: null,
      entry: null,
      orHigh: null,
      orLow: null,
      orMinutes: 15,
      setup: null,
      date: null,
      time: null,
      entryBar: null,
      interval: null,
      side: "buy",
      stop: input.request.stop ?? "or-mid",
      target: input.request.target ?? "1R",
      flatBy: null,
      configPath: input.paths.config,
      offline: input.request.entryOfflinePath ?? null,
      providerName: null,
      nowText: null,
      nowMs: input.nowMs,
      writePath: input.write ? input.paths.plan : null,
      existingPlanPath: input.paths.plan,
      allowNetwork: false,
      chartProvider: entryProvider,
    });
    plan = built.plan;
  } catch (error) {
    return stop(stages, symbol, input.date, "exit", messageOf(error));
  }
  if (plan.symbol !== symbol || plan.date !== input.date) {
    return stop(stages, symbol, input.date, "exit", "exit plan symbol or date does not match the entry");
  }
  if (!(plan.stop < plan.entry && plan.entry < plan.target)) {
    return stop(stages, symbol, input.date, "exit", "exit plan is invalid: a buy needs stop < entry < target");
  }
  const planFp = planFingerprint(plan as unknown as Record<string, unknown>);
  stages.push(stage({
    name: "exit",
    status: "passed",
    inputFile: input.paths.entry,
    inputModule: "trader-entry",
    outputFile: input.paths.plan,
    outputModule: "trader-timemachine",
    symbol,
    date: plan.date,
    dataTimestamp: plan.created_at,
    freshness: null,
    fingerprint: planFp,
    reason: null,
  }));
  persistProgress(input, stages, symbol, planFp, null);

  const priorCandidate = input.prior?.candidates.find((item) => item.symbol === symbol) ?? null;
  let tm;
  try {
    const tmPlan = loadPlan({
      planPath: input.paths.plan,
      symbol: null,
      side: "buy",
      date: null,
      entry: null,
      stop: null,
      target: null,
      entryTime: null,
      setup: "orb",
      orMinutes: 15,
      stopRule: "auto",
      nowMs: input.nowMs,
    });
    if (tmPlan.entry !== plan.entry || tmPlan.stop !== plan.stop || tmPlan.target !== plan.target) {
      return stop(stages, symbol, input.date, "timemachine", "TimeMachine plan prices do not match the Exit plan", planFp);
    }
    const chart = input.request.timemachineChart ?? await loadChart(input, symbol, plan.date);
    tm = runTimemachine({
      chart,
      plan: tmPlan,
      nowMs: input.nowMs,
      until: plan.flat_by,
    });
    if (input.write) writeTimemachineDocument(input.paths.timemachine, tm);
  } catch (error) {
    return stop(stages, symbol, input.date, "timemachine", messageOf(error), planFp);
  }
  if (tm.plan.entry !== plan.entry || tm.plan.stop !== plan.stop || tm.plan.target !== plan.target || tm.plan.date !== plan.date || tm.plan.symbol !== plan.symbol) {
    return stop(stages, symbol, input.date, "timemachine", "TimeMachine changed the Exit plan prices", planFp);
  }
  const tmPlanFp = planFingerprint(tm.plan as unknown as Record<string, unknown>);
  if (tmPlanFp !== planFp && (tm.plan.entry !== plan.entry || tm.plan.stop !== plan.stop || tm.plan.target !== plan.target)) {
    return stop(stages, symbol, input.date, "timemachine", "TimeMachine fingerprint does not match the Exit plan", planFp);
  }
  if (tm.verdict.includes("toward the stop")) {
    stages.push(stage({
      name: "timemachine",
      status: "blocked",
      inputFile: input.paths.plan,
      inputModule: "trader-exit",
      outputFile: input.paths.timemachine,
      outputModule: "trader-budget",
      symbol,
      date: plan.date,
      dataTimestamp: tm.data.last_bar,
      freshness: tm.source,
      fingerprint: planFp,
      reason: tm.verdict,
    }));
    return skipRest(stages, symbol, input.date, "timemachine", tm.verdict, planFp, null, "blocked");
  }
  if (priorCandidate?.planFingerprint && priorCandidate.planFingerprint !== planFp && input.request.resume === true) {
    return stop(stages, symbol, input.date, "timemachine", "the plan changed after TimeMachine evaluation; the previous result is invalid", planFp);
  }
  stages.push(stage({
    name: "timemachine",
    status: "passed",
    inputFile: input.paths.plan,
    inputModule: "trader-exit",
    outputFile: input.paths.timemachine,
    outputModule: "trader-budget",
    symbol,
    date: plan.date,
    dataTimestamp: tm.data.last_bar,
    freshness: tm.source,
    fingerprint: planFp,
    reason: tm.verdict,
  }));
  persistProgress(input, stages, symbol, planFp, null);

  let order;
  let priceFreshness = "missing";
  try {
    await prepareRiskInputs(input, symbol);
    const paper = inspectPaperBudgetConfig(input.paths.config);
    if (paper.config === null) {
      return stop(stages, symbol, input.date, "budget", paper.blockers[0] ?? "paper budget configuration is missing or invalid", planFp);
    }
    if (!paperSymbolAllowed(paper.config, symbol)) {
      return stop(stages, symbol, input.date, "budget", `${symbol} is not in allowed_symbols`, planFp);
    }
    const cfg = applyPaperBudgetToBudgetConfig(loadConfig(input.paths.config), paper.config);
    requireBudget(cfg, null);
    requireMaxLoss(cfg);
    const planDoc = readJsonFile(input.paths.plan, "plan");
    const currentFp = planFingerprint(planDoc as Record<string, unknown>);
    if (currentFp !== planFp) {
      return stop(stages, symbol, input.date, "budget", "the plan changed after TimeMachine evaluation", currentFp);
    }
    let price: number | null = null;
    if (existsSync(input.paths.prices)) {
      const pricesDoc = readJsonFile(input.paths.prices, "prices");
      const fresh = freshPrice(pricesDoc, symbol, input.nowMs);
      if (fresh.price !== null && fresh.fresh) {
        price = fresh.price;
        priceFreshness = "fresh";
      } else if (fresh.price !== null) {
        priceFreshness = "stale";
      }
    }
    if (price === null && isLiveNetworkRun(input.request, input.nowMs)) {
      return stop(stages, symbol, input.date, "budget", `no usable fresh IEX price for ${symbol} (${priceFreshness}). The plan entry was not used in its place.`, planFp);
    }
    let cash: number | null = null;
    if (existsSync(input.paths.portfolio)) {
      const portfolio = readJsonFile(input.paths.portfolio, "portfolio");
      cash = portfolio !== null && typeof portfolio === "object" ? asNumber((portfolio as { cash?: unknown }).cash) : null;
    }
    const sizing = sizeTrade({ plan: planDoc, cfg, price, cash, today: input.date });
    order = bracketOrder(sizing);
    if (order === null) {
      return stop(stages, symbol, input.date, "budget", sizing.refusal ?? "budget refused to size the plan", planFp);
    }
    if (input.write) {
      writeOrders(input.paths.orders, [order], cfg, `${input.paths.plan} (${plan.symbol} ${plan.setup} ${plan.date})`, input.nowMs);
    }
  } catch (error) {
    return stop(stages, symbol, input.date, "budget", messageOf(error), planFp);
  }
  const orderFp = riskFingerprint(order);
  stages.push(stage({
    name: "budget",
    status: "passed",
    inputFile: input.paths.plan,
    inputModule: "trader-exit",
    outputFile: input.paths.orders,
    outputModule: "trader-risk",
    symbol,
    date: plan.date,
    dataTimestamp: isoUtc(input.nowMs),
    freshness: priceFreshness,
    fingerprint: orderFp,
    reason: priceFreshness === "stale" ? "stale price ignored; sized at the plan entry" : null,
  }));
  persistProgress(input, stages, symbol, planFp, orderFp);

  try {
    const inputPaths = riskInputPaths(input.paths.workDir, {
      config: input.paths.config,
      portfolio: input.paths.portfolio,
      prices: input.paths.prices,
      broker: input.paths.broker,
    });
    const fixtureRun = Boolean(input.request.scannerFixturePath || input.request.entryOfflinePath || input.request.timemachineOfflinePath);
    const mode = resolveRiskInputMode(input.nowMs, input.request.inputMode ?? null);
    if (input.request.inputMode === "historical" || (mode === "historical" && input.request.allowNetwork === true && !fixtureRun)) {
      const limitation = historicalRiskLimitation(inputPaths);
      if (limitation !== null) {
        return stop(stages, symbol, input.date, "risk", limitation, planFp, orderFp);
      }
    }
    if (!existsSync(input.paths.broker)) {
      return stop(stages, symbol, input.date, "risk", `no broker state at ${input.paths.broker}: missing activity must not be treated as zero risk`, planFp, orderFp);
    }
    if (!existsSync(input.paths.portfolio)) {
      return stop(stages, symbol, input.date, "risk", `no portfolio at ${input.paths.portfolio}`, planFp, orderFp);
    }
    if (!existsSync(input.paths.prices)) {
      return stop(stages, symbol, input.date, "risk", `no prices at ${input.paths.prices}`, planFp, orderFp);
    }
    const ordersDoc = readJsonFile(input.paths.orders, "orders");
    const orders = ordersDoc !== null && typeof ordersDoc === "object" && Array.isArray((ordersDoc as { orders?: unknown }).orders)
      ? (ordersDoc as { orders: Array<Record<string, unknown>> }).orders
      : [];
    if (orders.length !== 1) {
      return stop(stages, symbol, input.date, "risk", "duplicate or missing Budget orders; Risk checks one proposed order per candidate", planFp, orderFp);
    }
    const currentOrderFp = riskFingerprint(orders[0] ?? {});
    if (currentOrderFp !== orderFp) {
      return stop(stages, symbol, input.date, "risk", "the order changed after Budget; Risk must check the exact Budget order", planFp, currentOrderFp);
    }
    if (priorCandidate?.orderFingerprint && priorCandidate.orderFingerprint !== currentOrderFp && input.request.resume === true) {
      return stop(stages, symbol, input.date, "risk", "the order changed after Risk evaluation; the previous verdict is invalid", planFp, currentOrderFp);
    }
    const assessment = assessFromFiles({
      ordersPath: input.paths.orders,
      configPath: input.paths.config,
      portfolioPath: input.paths.portfolio,
      pricesPath: input.paths.prices,
      statePath: input.paths.broker,
      outPath: input.paths.risk,
      nowMs: input.nowMs,
      write: input.write,
      requirePaperBudget: true,
    });
    const row = assessment.results[0];
    if (row === undefined) {
      return stop(stages, symbol, input.date, "risk", "Risk returned no verdict", planFp, orderFp);
    }
    if (row.fingerprint !== orderFp) {
      return stop(stages, symbol, input.date, "risk", "Risk fingerprint does not match the Budget order", planFp, orderFp);
    }
    if (assessment.date !== input.date || row.symbol !== symbol) {
      return stop(stages, symbol, input.date, "risk", "Risk verdict is not bound to this symbol and New York trading date", planFp, orderFp);
    }
    if (row.verdict !== "PASS") {
      stages.push(stage({
        name: "risk",
        status: "blocked",
        inputFile: input.paths.orders,
        inputModule: "trader-budget",
        outputFile: input.paths.risk,
        outputModule: null,
        symbol,
        date: assessment.date,
        dataTimestamp: assessment.checked_at ?? assessment.now_new_york,
        freshness: priceFreshness,
        fingerprint: row.fingerprint,
        reason: row.reasons.join(" | ") || "BLOCK",
      }));
      return {
        symbol,
        date: input.date,
        status: "blocked",
        stoppedAt: "risk",
        reason: row.reasons.join(" | ") || "BLOCK",
        planFingerprint: planFp,
        orderFingerprint: orderFp,
        stages,
      };
    }
    stages.push(stage({
      name: "risk",
      status: "passed",
      inputFile: input.paths.orders,
      inputModule: "trader-budget",
      outputFile: input.paths.risk,
      outputModule: null,
      symbol,
      date: assessment.date,
      dataTimestamp: assessment.checked_at ?? assessment.now_new_york,
      freshness: priceFreshness,
      fingerprint: row.fingerprint,
      reason: "PASS is a rules check, not authorization",
    }));
  } catch (error) {
    return stop(stages, symbol, input.date, "risk", messageOf(error), planFp, orderFp);
  }

  return {
    symbol,
    date: input.date,
    status: "passed",
    stoppedAt: null,
    reason: null,
    planFingerprint: planFp,
    orderFingerprint: orderFp,
    stages,
  };
}

/** A live run on real network data, as opposed to a fixture or historical replay. */
function isLiveNetworkRun(request: IntegrationRequest, nowMs: number): boolean {
  const fixtureRun = Boolean(request.scannerFixturePath || request.entryOfflinePath || request.timemachineOfflinePath);
  return request.allowNetwork === true && !fixtureRun && resolveRiskInputMode(nowMs, request.inputMode ?? null) === "live";
}

async function prepareRiskInputs(
  input: {
    readonly paths: IntegrationPaths;
    readonly nowMs: number;
    readonly write: boolean;
    readonly request: IntegrationRequest;
  },
  symbol: string,
): Promise<void> {
  const allowNetwork = input.request.allowNetwork === true;
  const fixtureRun = Boolean(input.request.scannerFixturePath || input.request.entryOfflinePath || input.request.timemachineOfflinePath);
  if (!allowNetwork || fixtureRun) return;
  const mode = resolveRiskInputMode(input.nowMs, input.request.inputMode ?? null);
  const paths = riskInputPaths(input.paths.workDir, {
    config: input.paths.config,
    portfolio: input.paths.portfolio,
    prices: input.paths.prices,
    broker: input.paths.broker,
  });
  if (mode === "historical") {
    if (input.write) {
      await writeHistoricalRiskPrices({
        workDir: input.paths.workDir,
        nowMs: input.nowMs,
        symbol,
        env: input.request.env ?? process.env,
        paths,
      });
    }
    return;
  }
  await writeLiveRiskInputs({
    workDir: input.paths.workDir,
    nowMs: input.nowMs,
    env: input.request.env ?? process.env,
    symbols: [symbol],
    paths,
    ...(input.request.paperTransport !== undefined ? { transport: input.request.paperTransport } : {}),
  });
}

async function loadChart(input: {
  readonly request: IntegrationRequest;
  readonly nowMs: number;
}, symbol: string, planDate: string): Promise<ParsedChart> {
  if (input.request.timemachineOfflinePath) {
    return loadTimemachineChart({
      symbol,
      nowMs: input.nowMs,
      planDate,
      offline: input.request.timemachineOfflinePath,
      provider: null,
      env: input.request.env ?? process.env,
      allowNetwork: false,
    });
  }
  if (input.request.allowNetwork) {
    return loadTimemachineChart({
      symbol,
      nowMs: input.nowMs,
      planDate,
      offline: null,
      provider: "alpaca",
      env: input.request.env ?? process.env,
      allowNetwork: true,
    });
  }
  throw new TraderIntegrationError("time machine needs an explicit data source: --offline-tm FILE, or network market data. No candle was invented.");
}

function resolveEntryProvider(request: IntegrationRequest): TraderEntryChartProvider {
  if (request.entryProvider !== undefined) return request.entryProvider;
  if (request.entryOfflinePath) return createOfflineTraderEntryProvider(request.entryOfflinePath);
  if (request.allowNetwork) {
    return selectTraderEntryProvider({ env: request.env ?? process.env, allowNetwork: true, prefer: "alpaca" });
  }
  throw new TraderIntegrationError("entry needs an explicit data source: --offline-entry FILE, or network market data. No candle was invented.");
}

function fixtureScanner(path: string): TraderScannerDataProvider {
  const raw = readJsonFile(path, "scanner fixture");
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TraderIntegrationError(`${path} is not a scanner fixture`);
  }
  const candles = (raw as { candles?: unknown }).candles;
  if (candles === null || typeof candles !== "object" || Array.isArray(candles)) {
    throw new TraderIntegrationError(`${path} needs a candles object`);
  }
  return createFixtureTraderScannerProvider({ candles: candles as Record<string, TraderScannerCandle[]> });
}

function uniqueBullish(results: readonly TraderScannerResult[], symbol: string | null): TraderScannerResult[] {
  const seen = new Set<string>();
  const out: TraderScannerResult[] = [];
  for (const item of results) {
    if (item.direction !== "bullish") continue;
    if (symbol !== null && item.symbol !== symbol.toUpperCase()) continue;
    if (seen.has(item.symbol)) continue;
    seen.add(item.symbol);
    out.push(item);
  }
  return out;
}

function persistProgress(
  input: { readonly write: boolean; readonly paths: IntegrationPaths; readonly nowMs: number; readonly date: string },
  stages: StageRecord[],
  symbol: string,
  planFp: string | null,
  orderFp: string | null,
): void {
  if (!input.write) return;
  const stamp = newYorkStamp(input.nowMs);
  if (stamp === null) return;
  writeIntegrationDocument(input.paths.integration, snapshot({
    paths: input.paths,
    nowMs: input.nowMs,
    stamp,
    status: "incomplete",
    reason: "workflow in progress; incomplete is not success",
    candidates: [{
      symbol,
      date: input.date,
      status: "failed",
      stoppedAt: stages[stages.length - 1]?.name ?? "scanner",
      reason: "workflow in progress; incomplete is not success",
      planFingerprint: planFp,
      orderFingerprint: orderFp,
      stages,
    }],
  }));
}

function stage(record: StageRecord): StageRecord {
  return record;
}

function stop(
  stages: StageRecord[],
  symbol: string | null,
  date: string,
  name: PipelineStageName,
  reason: string,
  planFp: string | null = null,
  orderFp: string | null = null,
): CandidateRecord {
  stages.push(stage({
    name,
    status: "failed",
    inputFile: null,
    inputModule: previousModule(name),
    outputFile: null,
    outputModule: nextModule(name),
    symbol,
    date,
    dataTimestamp: null,
    freshness: null,
    fingerprint: planFp ?? orderFp,
    reason,
  }));
  return skipRest(stages, symbol, date, name, reason, planFp, orderFp, "failed");
}

function skipRest(
  stages: StageRecord[],
  symbol: string | null,
  date: string,
  stoppedAt: PipelineStageName,
  reason: string,
  planFp: string | null,
  orderFp: string | null,
  status: "failed" | "blocked",
): CandidateRecord {
  const start = PIPELINE_STAGES.indexOf(stoppedAt) + 1;
  for (const name of PIPELINE_STAGES.slice(start)) {
    stages.push(stage({
      name,
      status: "skipped",
      inputFile: null,
      inputModule: previousModule(name),
      outputFile: null,
      outputModule: nextModule(name),
      symbol,
      date,
      dataTimestamp: null,
      freshness: null,
      fingerprint: null,
      reason: `skipped because ${stoppedAt} did not pass`,
    }));
  }
  return {
    symbol: symbol ?? "",
    date,
    status,
    stoppedAt,
    reason,
    planFingerprint: planFp,
    orderFingerprint: orderFp,
    stages,
  };
}

function failedCandidate(
  symbol: string | null,
  date: string,
  stoppedAt: PipelineStageName,
  reason: string,
  dataTimestamp: string | null = null,
  freshness: string | null = null,
): CandidateRecord {
  const stages: StageRecord[] = [stage({
    name: "scanner",
    status: "failed",
    inputFile: null,
    inputModule: null,
    outputFile: null,
    outputModule: "trader-entry",
    symbol,
    date,
    dataTimestamp,
    freshness,
    fingerprint: null,
    reason,
  })];
  return skipRest(stages, symbol, date, "scanner", reason, null, null, "failed");
}

function snapshot(input: {
  readonly paths: IntegrationPaths;
  readonly nowMs: number;
  readonly stamp: { dateKey: string; hour: number; minute: number };
  readonly status: IntegrationDocument["status"];
  readonly reason: string | null;
  readonly candidates: readonly CandidateRecord[];
}): IntegrationDocument {
  return {
    created_by: "trader-integration",
    checked_at: isoUtc(input.nowMs),
    now_new_york: `${input.stamp.dateKey} ${pad(input.stamp.hour)}:${pad(input.stamp.minute)}`,
    date: input.stamp.dateKey,
    workDir: input.paths.workDir,
    status: input.status,
    reason: input.reason,
    candidates: input.candidates,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    note: INTEGRATION_NOTE,
  };
}

function finish(input: {
  readonly paths: IntegrationPaths;
  readonly nowMs: number;
  readonly stamp: { dateKey: string; hour: number; minute: number };
  readonly write: boolean;
  readonly status: IntegrationDocument["status"];
  readonly reason: string | null;
  readonly candidates: readonly CandidateRecord[];
}): IntegrationDocument {
  const doc = snapshot(input);
  if (input.write) writeIntegrationDocument(input.paths.integration, doc);
  return doc;
}

function previousModule(name: PipelineStageName): string | null {
  return {
    scanner: null,
    entry: "trader-scanner",
    exit: "trader-entry",
    timemachine: "trader-exit",
    budget: "trader-timemachine",
    risk: "trader-budget",
  }[name];
}

function nextModule(name: PipelineStageName): string | null {
  return {
    scanner: "trader-entry",
    entry: "trader-exit",
    exit: "trader-timemachine",
    timemachine: "trader-budget",
    budget: "trader-risk",
    risk: null,
  }[name];
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "integration stage failed";
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function readSavedIntegration(path: string): IntegrationDocument | null {
  return readIntegrationDocument(path);
}

export { bindSavedVerdicts };
