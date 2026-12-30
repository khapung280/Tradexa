import { mkdirSync, readFileSync } from "node:fs";
import { readStockMarketDataConfig } from "../stocks/config/alpaca.js";
import { overlayCredentialSource, selectPaperIexEnv } from "../trader-alpaca-auth/run.js";
import { inspectPaperBudgetConfig } from "../trader-budget/paperConfig.js";
import { orderExceedsPaperBudget, reconcilePaperBudget, snapshotFromAccount } from "../trader-budget/paperReconcile.js";
import { parseNow } from "../trader-entry/time.js";
import { selectTraderEntryProvider } from "../trader-entry/provider/select.js";
import type { TraderEntryChartProvider } from "../trader-entry/provider/contract.js";
import { createFixtureTraderScannerProvider } from "../trader-scanner/provider/fixture.js";
import { selectTraderScannerProvider } from "../trader-scanner/provider/select.js";
import type { TraderScannerHttpTransport } from "../trader-scanner/provider/alpaca.js";
import type { TraderScannerDataProvider } from "../trader-scanner/provider/contract.js";
import { runTraderScanner } from "../trader-scanner/scan.js";
import type { TraderScannerCandle, TraderScannerScan } from "../trader-scanner/types.js";
import type { ParsedChart } from "../trader-timemachine/bars.js";
import { TRADER_PAPER_ORDER_SUBMISSION_ENABLED } from "../trader-paperbroker/types.js";
import type { PaperBrokerHttpTransport } from "../trader-paperbroker/types.js";
import { runTraderPaperValidation } from "../trader-papervalidation/run.js";
import type { PaperValidationState } from "../trader-papervalidation/types.js";
import { TraderPaperReadinessError } from "./errors.js";
import { evaluateMarketData, marketDataPassed, type MarketDataSymbolResult } from "./marketData.js";
import { paperReadinessPaths, type PaperReadinessPaths } from "./paths.js";
import { readPaperReadinessState, writePaperReadinessState } from "./persist.js";
import {
  PAPERREADINESS_NOTE,
  PAPERREADINESS_STAGES,
  type PaperReadinessMarketData,
  type PaperReadinessStage,
  type PaperReadinessState,
  type PaperReadinessVerdict,
} from "./types.js";

export type PaperReadinessRequest = {
  readonly workDir?: string;
  readonly nowText?: string | null;
  readonly nowMs?: number;
  readonly write?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  readonly transport?: PaperBrokerHttpTransport;
  readonly scannerTransport?: TraderScannerHttpTransport;
  readonly scannerProvider?: TraderScannerDataProvider;
  readonly entryProvider?: TraderEntryChartProvider;
  readonly allowNetwork?: boolean;
  readonly credentialSource?: "market_data" | "paper";
  readonly scannerFixturePath?: string | null;
  readonly entryOfflinePath?: string | null;
  readonly timemachineOfflinePath?: string | null;
  readonly timemachineChart?: ParsedChart;
  readonly reusePipelineFiles?: boolean;
  readonly symbol?: string | null;
  readonly stop?: string | null;
  readonly target?: string | null;
  readonly paths?: Partial<PaperReadinessPaths>;
};

export async function runTraderPaperReadiness(request: PaperReadinessRequest = {}): Promise<PaperReadinessState> {
  if (TRADER_PAPER_ORDER_SUBMISSION_ENABLED) {
    throw new TraderPaperReadinessError("PaperBroker submission is enabled. PaperReadiness refuses to run.");
  }
  const paths = paperReadinessPaths({
    ...(request.workDir !== undefined ? { workDir: request.workDir } : {}),
    ...request.paths,
  });
  mkdirSync(paths.dir, { recursive: true });
  const nowMs = request.nowMs ?? parseNow(request.nowText);
  readPaperReadinessState(paths.state);

  const liveEvaluation = request.allowNetwork === true;
  const credentialSource = request.credentialSource ?? (liveEvaluation ? "paper" : undefined);
  const env = liveEvaluation && credentialSource === "paper"
    ? selectPaperIexEnv(request.env ?? process.env)
    : overlayCredentialSource(request.env ?? process.env, credentialSource);
  const paperBudget = inspectPaperBudgetConfig(paths.config);
  if (paperBudget.status !== "VALID") {
    return finish(paths, request.write !== false, blockedState({
      liveEvaluation,
      reason: paperBudget.blockers[0] ?? "paper budget configuration is missing or invalid",
      market: emptyMarket(liveEvaluation, paperBudget.status === "MISSING" ? "missing_budget" : "invalid_budget"),
    }));
  }
  const fixturePath = request.scannerFixturePath ?? null;
  if (liveEvaluation && fixturePath !== null) {
    return finish(paths, request.write !== false, blockedState({
      liveEvaluation,
      reason: "Fixture candidates cannot be used as live candidates.",
      market: emptyMarket(true, "fixture_live_mix"),
    }));
  }
  if (!liveEvaluation && fixturePath === null && request.scannerProvider === undefined) {
    return finish(paths, request.write !== false, blockedState({
      liveEvaluation,
      reason: "explicit data sources are required: --scanner-fixture FILE --offline-entry FILE --offline-tm FILE, or --network. No market data was invented.",
      market: emptyMarket(false, "missing_data_source"),
    }));
  }

  const marketEval = await evaluateSources({
    request,
    env,
    nowMs,
    liveEvaluation,
    fixturePath,
  });

  let validation: PaperValidationState | null = null;
  try {
    validation = await runTraderPaperValidation({
      workDir: paths.workDir,
      nowMs,
      write: request.write !== false,
      env,
      inputMode: "live",
      ...(request.transport !== undefined ? { transport: request.transport } : {}),
      paths: {
        paperbrokerConfig: paths.paperbrokerConfig,
        paperbrokerState: paths.paperbrokerState,
        state: paths.papervalidationState,
      },
      ...(request.reusePipelineFiles === true ? { reusePipelineFiles: true } : {}),
      integration: {
        allowNetwork: liveEvaluation,
        env,
        scannerFixturePath: liveEvaluation ? null : fixturePath,
        entryOfflinePath: request.entryOfflinePath ?? null,
        timemachineOfflinePath: request.timemachineOfflinePath ?? null,
        symbol: request.symbol ?? null,
        stop: request.stop ?? null,
        target: request.target ?? null,
        ...(request.timemachineChart !== undefined ? { timemachineChart: request.timemachineChart } : {}),
        ...(request.scannerProvider !== undefined ? { scannerProvider: request.scannerProvider } : {}),
        ...(liveEvaluation && request.scannerProvider === undefined
          ? {
              scannerProvider: selectTraderScannerProvider({
                env,
                allowNetwork: true,
                ...(request.scannerTransport !== undefined ? { transport: request.scannerTransport } : {}),
              }),
            }
          : {}),
        ...(request.entryProvider !== undefined
          ? { entryProvider: request.entryProvider }
          : liveEvaluation && request.entryOfflinePath == null
            ? { entryProvider: selectTraderEntryProvider({ env, allowNetwork: true, prefer: "alpaca" }) }
            : {}),
      },
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "trader-papervalidation failed";
    return finish(paths, request.write !== false, assemble({
      liveEvaluation,
      market: marketEval.market,
      scan: marketEval.scan,
      validation: null,
      verdict: "BLOCK",
      reason,
      blockers: unique([reason, ...marketBlockers(marketEval.market)]),
    }));
  }

  const dataOk = marketDataPassed(marketEval.market);
  const noCandidate = dataOk && isNoCandidate(validation, marketEval.scan);
  const blockers = [
    ...marketBlockers(marketEval.market),
    ...validationBlockers(validation, noCandidate),
  ];
  if (validation.orderAuthorized !== false || validation.submissionEnabled !== false || validation.submitted !== false) {
    blockers.push("execution authorization flags were not false");
  }
  if (TRADER_PAPER_ORDER_SUBMISSION_ENABLED) {
    blockers.push("PaperBroker submission is enabled");
  }
  if (paperBudget.config !== null && validation.account !== null) {
    const reconciliation = reconcilePaperBudget({
      config: paperBudget.config,
      account: snapshotFromAccount({
        account: validation.account,
        positions: validation.positions,
        openOrders: validation.open_orders,
        retrievedAt: validation.account.retrieved_at,
      }),
    });
    if (!reconciliation.ok) blockers.push(...reconciliation.blockers);
  }
  if (validation.verdict === "DRY_RUN_PASS" && paperBudget.config !== null) {
    const prepared = validation.bracket?.prepared;
    const qty = prepared === null || prepared === undefined ? null : Number(prepared.qty);
    if (prepared === null || prepared === undefined || qty === null) {
      blockers.push("prepared paper order is incomplete for budget validation");
    } else {
      const remaining = validation.account === null ? null : reconcilePaperBudget({
        config: paperBudget.config,
        account: snapshotFromAccount({
          account: validation.account,
          positions: validation.positions,
          openOrders: validation.open_orders,
          retrievedAt: validation.account.retrieved_at,
        }),
      }).remaining_allocation;
      const exceeded = orderExceedsPaperBudget({
        config: paperBudget.config,
        symbol: prepared.symbol,
        qty,
        entry: prepared.entry,
        stop: prepared.stop,
        buyingPower: validation.account?.buying_power ?? null,
        remainingAllocation: remaining,
        openPositions: validation.positions.length,
      });
      if (exceeded !== null) blockers.push(exceeded);
    }
  }

  let verdict: PaperReadinessVerdict = "BLOCK";
  let reason: string | null = blockers[0] ?? validation.reason ?? "readiness checks did not pass";
  const budgetBlocked = blockers.some((item) => /allocation|buying power|allowed_symbols|paper budget|max_concurrent|max order|max_order|remaining paper/i.test(item));
  if (dataOk && noCandidate && !budgetBlocked) {
    verdict = "NO_CANDIDATE";
    reason = validation.reason ?? "no genuine scanner setup. No candidate was manufactured.";
  } else if (dataOk && validation.verdict === "DRY_RUN_PASS" && blockers.length === 0) {
    verdict = "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION";
    reason = null;
  }

  return finish(paths, request.write !== false, assemble({
    liveEvaluation,
    market: marketEval.market,
    scan: marketEval.scan,
    validation,
    verdict,
    reason,
    blockers: verdict === "READY_FOR_EXPLICIT_PAPER_AUTHORIZATION" ? [] : unique(blockers.length > 0 ? blockers : [reason ?? "BLOCK"]),
  }));
}

async function evaluateSources(input: {
  readonly request: PaperReadinessRequest;
  readonly env: NodeJS.ProcessEnv;
  readonly nowMs: number;
  readonly liveEvaluation: boolean;
  readonly fixturePath: string | null;
}): Promise<{ readonly market: PaperReadinessMarketData; readonly scan: TraderScannerScan | null }> {
  let provider = input.request.scannerProvider;
  if (provider === undefined && input.fixturePath !== null) {
    provider = fixtureProvider(input.fixturePath);
  }
  if (provider === undefined && input.liveEvaluation) {
    const config = readStockMarketDataConfig(input.env);
    if (!config.ok) {
      const scan = await runTraderScanner({
        provider: selectTraderScannerProvider({ env: input.env, allowNetwork: true }),
        nowMs: input.nowMs,
        symbol: input.request.symbol ?? null,
      });
      return {
        scan,
        market: evaluateMarketData({
          liveEvaluation: true,
          scan,
          symbols: [],
          nowMs: input.nowMs,
          expectedProvider: "alpaca_iex",
          expectedFeed: "iex",
        }),
      };
    }
    provider = selectTraderScannerProvider({
      env: input.env,
      allowNetwork: true,
      ...(input.request.scannerTransport !== undefined ? { transport: input.request.scannerTransport } : {}),
    });
  }
  if (provider === undefined) {
    return { scan: null, market: emptyMarket(input.liveEvaluation, "missing_data_source") };
  }

  const scan = await runTraderScanner({
    provider,
    nowMs: input.nowMs,
    symbol: input.request.symbol ?? null,
  });
  const symbols = await collectSymbols(provider, scan, input.nowMs, input.request.symbol ?? null, input.liveEvaluation);
  return {
    scan,
    market: evaluateMarketData({
      liveEvaluation: input.liveEvaluation,
      scan,
      symbols,
      nowMs: input.nowMs,
      expectedProvider: input.liveEvaluation ? "alpaca_iex" : "fixture",
      expectedFeed: input.liveEvaluation ? "iex" : "fixture",
    }),
  };
}

async function collectSymbols(
  provider: TraderScannerDataProvider,
  scan: TraderScannerScan,
  nowMs: number,
  symbol: string | null,
  liveEvaluation: boolean,
): Promise<MarketDataSymbolResult[]> {
  const wanted = symbol !== null
    ? [symbol.trim().toUpperCase()]
    : provider.listUniverse().map((item) => item.symbol);
  const rows: MarketDataSymbolResult[] = [];
  for (const item of wanted) {
    const batch = await provider.getDailyCandles(item, nowMs);
    if ("error" in batch) {
      if (!liveEvaluation && symbol === null && batch.error === "missing_history") continue;
      rows.push({ symbol: item, candles: [], error: batch.error });
      continue;
    }
    rows.push({ symbol: item, candles: batch.candles, error: null });
  }
  if (rows.length === 0 && scan.issues[0]?.code) {
    rows.push({ symbol: scan.issues[0].symbol ?? "UNKNOWN", candles: [], error: scan.issues[0].code });
  }
  return rows;
}

function fixtureProvider(path: string): TraderScannerDataProvider {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderPaperReadinessError(`${path} is not a scanner fixture: ${error instanceof Error ? error.message : "invalid JSON"}`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TraderPaperReadinessError(`${path} is not a scanner fixture`);
  }
  const candles = (raw as { candles?: unknown }).candles;
  if (candles === null || typeof candles !== "object" || Array.isArray(candles)) {
    throw new TraderPaperReadinessError(`${path} is missing fixture candles`);
  }
  return createFixtureTraderScannerProvider({
    candles: candles as Record<string, readonly TraderScannerCandle[]>,
  });
}

function isNoCandidate(validation: PaperValidationState, scan: TraderScannerScan | null): boolean {
  if (scan?.scanStatus === "NO_SETUP_FOUND") return true;
  const reason = validation.reason ?? validation.integration?.reason ?? "";
  return /no scanner setup|no bullish scanner setup|no candidate/i.test(reason);
}

function marketBlockers(market: PaperReadinessMarketData): string[] {
  return market.checks.filter((item) => !item.ok).map((item) => item.detail ?? item.name);
}

function validationBlockers(validation: PaperValidationState, noCandidate: boolean): string[] {
  if (validation.verdict === "DRY_RUN_PASS") return [];
  if (noCandidate) return [];
  const stageReasons = validation.stages
    .filter((item) => item.status === "blocked")
    .map((item) => `${item.name}: ${item.reason ?? "blocked"}`);
  return unique([validation.reason ?? "PaperValidation blocked", ...stageReasons]);
}

function assemble(input: {
  readonly liveEvaluation: boolean;
  readonly market: PaperReadinessMarketData;
  readonly scan: TraderScannerScan | null;
  readonly validation: PaperValidationState | null;
  readonly verdict: PaperReadinessVerdict;
  readonly reason: string | null;
  readonly blockers: readonly string[];
}): Omit<PaperReadinessState, "checksum"> {
  const validation = input.validation;
  const account = validation?.account ?? null;
  const exposure = validation === null
    ? null
    : (validation.buying_power?.existing_position_value ?? 0) + (validation.buying_power?.open_order_notional ?? 0);
  return {
    schema: 1,
    created_by: "trader-paperreadiness",
    verdict: input.verdict,
    reason: input.reason,
    blockers: input.blockers,
    live_evaluation: input.liveEvaluation,
    market_data: input.market,
    scanner: input.scan,
    stages: buildStages(input.market, input.scan, validation, input.verdict),
    paper_validation_verdict: validation?.verdict ?? null,
    account_snapshot_utc: validation?.last_successful_sync ?? null,
    buying_power: account?.buying_power ?? null,
    cash: account?.cash ?? null,
    equity: account?.equity ?? null,
    positions_count: validation?.positions.length ?? 0,
    open_orders_count: validation?.open_orders.length ?? 0,
    existing_exposure: exposure,
    paper_validation: validation,
    submitted: false,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    submissionEnabled: false,
    note: PAPERREADINESS_NOTE,
  };
}

function buildStages(
  market: PaperReadinessMarketData,
  scan: TraderScannerScan | null,
  validation: PaperValidationState | null,
  verdict: PaperReadinessVerdict,
): PaperReadinessStage[] {
  const stages: PaperReadinessStage[] = [
    stage("market_data", marketDataPassed(market) ? "passed" : "blocked", market.checks.find((item) => !item.ok)?.detail ?? null),
  ];
  for (const name of PAPERREADINESS_STAGES) {
    if (name === "market_data") continue;
    if (name === "papervalidation") {
      stages.push(stage(
        "papervalidation",
        validation?.verdict === "DRY_RUN_PASS" ? "passed" : verdict === "NO_CANDIDATE" ? "no_candidate" : "blocked",
        validation?.reason ?? (validation === null ? "PaperValidation did not run" : null),
      ));
      continue;
    }
    const found = validation?.stages.find((item) => item.name === name);
    if (found === undefined) {
      stages.push(stage(name, validation === null ? "skipped" : "blocked", validation?.reason ?? "stage did not run"));
      continue;
    }
    if (name === "scanner" && verdict === "NO_CANDIDATE") {
      stages.push(stage("scanner", "no_candidate", found.reason ?? scan?.scanStatus ?? "no setup"));
      continue;
    }
    stages.push(stage(
      name,
      found.status === "passed" ? "passed" : found.status === "skipped" ? "skipped" : "blocked",
      found.reason,
    ));
  }
  return stages;
}

function blockedState(input: {
  readonly liveEvaluation: boolean;
  readonly reason: string;
  readonly market: PaperReadinessMarketData;
}): Omit<PaperReadinessState, "checksum"> {
  return assemble({
    liveEvaluation: input.liveEvaluation,
    market: input.market,
    scan: null,
    validation: null,
    verdict: "BLOCK",
    reason: input.reason,
    blockers: [input.reason],
  });
}

function emptyMarket(liveEvaluation: boolean, error: string): PaperReadinessMarketData {
  return {
    provider: liveEvaluation ? "alpaca_iex" : "unavailable",
    feed: liveEvaluation ? "iex" : null,
    intended_feed: "iex",
    live_evaluation: liveEvaluation,
    retrieval_ok: false,
    error_code: error,
    symbols_requested: 0,
    symbols_with_candles: 0,
    completed_candle_count: 0,
    latest_completed_candle_utc: null,
    freshness: "unavailable",
    checks: [{ name: "historical_retrieval", ok: false, detail: error }],
  };
}

function finish(paths: PaperReadinessPaths, write: boolean, state: Omit<PaperReadinessState, "checksum">): PaperReadinessState {
  if (!write) return { ...state, checksum: "" };
  return writePaperReadinessState(paths.state, state);
}

function stage(name: PaperReadinessStage["name"], status: PaperReadinessStage["status"], reason: string | null): PaperReadinessStage {
  return { name, status, reason };
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values.filter((item) => item.trim() !== ""))];
}
