# Legacy Demo Workflow Cleanup Report

Date: 2026-12-23

This cleanup removed the old Dukascopy/JForex Demo Account **trading** workflow. It did not delete the Forex system. The JForex market-data collector, Dukascopy historical dataset, candle storage, paused OANDA/Forex modules, and Alpaca Paper Trading were left in place.

No broker order was submitted. Paper and live execution were not enabled. `orderAuthorized` remains false. PaperBroker submission remains disabled. `PRACTICE_ORDER_NETWORK_ENABLED` remains false. Forex/OANDA safety flags and account state were not changed. Datasets and historical records were not deleted. Nothing was committed or pushed. `.env` and Alpaca credentials were not changed.

## Inspection before changes

The repository uses the word `demo` for two different things:

1. The old Demo Account trading workflow: mock execution, guarded demo submission, Demo planning UI, and the Java order-submit classes.
2. Shared read-only market-data infrastructure: the JForex collector still logs into a Dukascopy DEMO account to collect candles. Those files are named `demo*` because of that login, not because they place orders.

Paused Forex safety gates and research modules were treated as keep-and-review items. Uncertain files were not deleted.

### Demo-account trading and execution, identified for removal

- Dashboard page `Demo planning` and route `/api/demo-planning`
- `src/jforex/execution/guardedDemo.ts`
- `src/jforex/execution/mockBroker.ts`
- `src/jforex/execution/lifecycle.ts`
- `src/jforex/execution/states.ts`
- `src/jforex/execution/futureInterface.ts`
- `src/jforex/execution/store.ts`
- `src/jforex/execution/diagnostics.ts`
- `services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/GuardedDemoExecution.java`
- `services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/JForexArmedSubmit.java`
- Trading-only tests: `tests/jforex-guarded-demo.test.ts`, `tests/jforex-execution.test.ts`, `StageTwoATest.java`

### Shared Forex market-data infrastructure, preserved

- JForex collector: `src/jforex/demoClient.ts`, `demoProtocol.ts`, `demoCollectionRun.ts`, `demoCollectionSupervisor.ts`, `demoCollectionSchedule.ts`, `collectorResume.ts`, startup/recovery/session-health modules
- Candle storage and signal display: `demoCandleStore.ts`, `demoSignalPanel.ts`, `/api/demo-signal`, Demo signal page
- Adapter read-only session: `DemoAdapterMain.java`, `JforexReadOnlySession.java`, `ProtocolServer.java`, `HistoricalM1Fetch.java`
- Collector scripts and scheduled-task files
- Dukascopy native CSV historical dataset and `services/dukascopy-downloader`
- Candle files under `output/demo-signal-candles/` and collection output
- Collector credentials still required for read-only login: `JFOREX_DEMO_USERNAME`, `JFOREX_DEMO_PASSWORD`, `TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED`, `TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED`, `TRADEXA_DEMO_COLLECTION_*`, `TRADEXA_DEMO_CANDLE_STORE`

### Paused Forex / OANDA modules, preserved

- `src/oanda/**`
- Forex risk policies and safety gates: `demoRiskPolicy.ts`, `riskGate.ts`, `preflight.ts`, `firstOrderReadiness.ts`, `positionPlan.ts`, margin/amount/conversion modules
- `src/jforex/execution/authorization.ts`, still imported by `preflight.ts` and margin-safety tests
- Emergency halt reading, now in `src/jforex/emergencyHalt.ts`, still used by operations and OANDA readiness
- Historical research reports and `docs/phase-10/*`

### Alpaca Paper Trading, preserved

- Alpaca IEX market-data provider
- Alpaca Paper account integration
- Trader-PaperSim, Trader-PaperBroker, Trader-PaperValidation, Trader-PaperReadiness, Trader-PaperBudget
- Phase 49 readiness work was not continued

## Files removed

- `src/jforex/execution/diagnostics.ts`
- `src/jforex/execution/futureInterface.ts`
- `src/jforex/execution/guardedDemo.ts`
- `src/jforex/execution/lifecycle.ts`
- `src/jforex/execution/mockBroker.ts`
- `src/jforex/execution/states.ts`
- `src/jforex/execution/store.ts`
- `services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/GuardedDemoExecution.java`
- `services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/JForexArmedSubmit.java`
- `services/dukascopy-demo-adapter/src/test/java/com/tradexa/jforexdemo/StageTwoATest.java`
- `tests/jforex-execution.test.ts`
- `tests/jforex-guarded-demo.test.ts`

## Files changed

- `src/jforex/emergencyHalt.ts` — added. Read-only halt lookup extracted from the deleted execution store so OANDA readiness and the operations overview keep the same fail-closed halt behavior.
- `src/web/api.ts` — removed `/api/demo-planning`. Halt lookup now uses `emergencyHalt.ts`. Order POST routes still return 403.
- `src/web/operations.ts` — stopped calling demo-planning diagnostics. Overview still reports collector status, halt, and closed execution flags.
- `src/web/public/index.html` — removed the Demo planning nav button. Banner now says monitoring only.
- `src/web/public/app.js` — removed the Demo planning renderer.
- `services/dukascopy-demo-adapter/src/test/java/com/tradexa/jforexdemo/StageOneTest.java` — adapter source scan now requires that no submit class remains.
- Tests updated so they no longer depend on the planning route or deleted execution store: `tests/dashboard.test.ts`, `tests/jforex-demo.test.ts`, `tests/jforex-candle-provenance.test.ts`, `tests/jforex-adapter-label-isolation.test.ts`, `tests/jforex-signal-pipeline.test.ts`, `tests/jforex-readiness-trust-boundary.test.ts`, `tests/jforex-runtime-safety-harness.test.ts`, `tests/jforex-margin-safety.test.ts`, `tests/jforex-adversarial-safety.test.ts`, `tests/oanda-practice-daily-loss.test.ts`, `tests/jforex-strategy-signals.test.ts`

`tests/jforex-strategy-signals.test.ts` still scans TypeScript for a JForex armed submit path. It now skips `src/trader-paperbroker/`, because that folder is the preserved Alpaca PaperBroker client and is not part of the Demo Account workflow.

## Legacy workflow components removed

- Demo planning dashboard page, renderer, and `/api/demo-planning`
- Mock guarded Demo execution runner
- Mock broker lifecycle and order-state machine
- Demo execution SQLite writer (`DemoExecutionStore`)
- Java guarded Demo execution gate
- Java `IEngine.submitOrder` class
- Trading-only unit tests for those components

The collector adapter remains read-only. `ProtocolServer` still refuses `submitOrder`, `buy`, `sell`, `close`, `cancel`, `modify`, `openPosition`, and `closePosition` with `execution_not_available`. Dashboard `POST /api/order`, `/api/demo/submit`, and `/api/submit` still return 403.

## Forex systems preserved

- JForex active market-data collector and supervisor
- Dukascopy native CSV historical dataset
- Existing Forex candle storage: `output/demo-signal-candles/eurusd-bid.jsonl` and rejection log
- `data/tradexa-demo.db` was not deleted. The halt reader still opens it read-only. Live operations read returned `emergencyHalt=fail_closed`.
- Demo signal page and `/api/demo-signal`
- Paused OANDA Practice modules and dashboard pages
- Forex risk policies, safety gates, preflight, first-order readiness, margin research, and historical reports
- Collector environment variables, because the read-only collector still uses them

## Alpaca Paper Trading systems preserved

- Alpaca IEX provider and paper-account integration
- Trader-PaperSim, PaperBroker, PaperValidation, PaperReadiness, PaperBudget pages and APIs
- `TRADER_PAPER_ORDER_SUBMISSION_ENABLED = false`
- Live dashboard checks: PaperBroker `orderAuthorized=false`, `submissionEnabled=false`

## Remaining references and why they remain

### Required shared infrastructure

- `demo*` collector, candle-store, supervisor, and Demo signal names. These are the active JForex read-only market-data path.
- `JFOREX_DEMO_USERNAME` / `JFOREX_DEMO_PASSWORD` and related `TRADEXA_JFOREX_DEMO_*` / `TRADEXA_DEMO_COLLECTION_*` flags. The collector still needs them. They were not removed from the environment.
- `manualDemoExecutionEnabled: false` on operations, signal, resume, and mobile contracts. The Android app and collector resume path still require this closed flag.
- Overview labels such as `DEMO broker`, `DEMO candle collection`, and `DEMO connection`. These describe the collector login and store, not a trading ticket.
- `src/jforex/demoProtocol.ts` and `ProtocolServer.java` still name `submitOrder` so those commands can be recognized and refused.
- `src/jforex/emergencyHalt.ts` still reads `data/tradexa-demo.db`. OANDA readiness and the operations overview use that halt. The database file is historical safety state and was not deleted.
- `src/jforex/demoRiskPolicy.ts` remains because OANDA practice risk modules import `DEMO_RISK_POLICY`.
- `src/jforex/execution/authorization.ts` remains because `preflight.ts` and margin-safety tests still use it as a paused Forex safety gate.
- `src/trader-paperbroker` `submitOrder` is Alpaca PaperBroker code. Submission stays disabled.

### Historical documentation

These files still describe the removed trading workflow. They were left as historical records:

- `docs/phase-10/stage-2a-guarded-demo-execution.md`
- `docs/phase-10/stage-2-manual-demo-readiness.md`
- `docs/phase-10/stage-2b-first-demo-preflight.md`
- `docs/phase-10/stage-1.11-execution-safety-foundation.md`
- Other `docs/phase-10/*` audits that mention `/api/demo-planning`, `JForexArmedSubmit`, or `GuardedDemoExecution`
- Earlier phase reports such as `QUANTCONNECT_QC0_ARCHITECTURE_REPORT.md` and `PHASE_22_OANDA_PRACTICE_READINESS_REPORT.md`

Tests that still request `/api/demo-planning` now assert that the route is gone (`404`) and that order POST remains refused.

### Unused legacy references requiring cleanup, held for review

These were not deleted because their purpose is mixed, paused, or uncertain:

- `src/jforex/firstOrderReadiness.ts`, `preflight.ts`, `positionPlan.ts`, `riskGate.ts`, `margin.ts`, `amount.ts`, `marginEstimate.ts`, `brokerQuote.ts`, `amountUnits.ts`, `marginReconcile.ts`, `marginPolicyCandidates.ts`
- `src/jforex/manualPreviewCapture.ts`, `userReportedPreview.ts`, `lastReadOnlyObservation.ts`, `signalReadiness.ts`
- `src/jforex/execution/authorization.ts`
- `services/dukascopy-demo-adapter/.../AmountConversion.java`
- Operations safety mode string `DEMO_PLANNING_AND_TESTING_ONLY`
- `DEMO_RISK_POLICY.policyScope = "DEMO_PLANNING_AND_TESTING_ONLY"`
- Related paused-Forex tests: first-order readiness, preflight, position plan, stage 18, user-reported preview, margin safety, manual preview capture

These look like paused Forex safety/research modules rather than a live Demo trading ticket. They were reported instead of removed.

## Tests, typecheck, and build

- TypeScript typecheck: `npx tsc --noEmit` passed
- Production build: `npm run build` (`tsc`) passed
- Adapter Maven tests: `mvn -q test` in `services/dukascopy-demo-adapter` passed
- Targeted dashboard / collector / safety / OANDA / Alpaca paper run: 36 files, 399 tests, passed
- Broader preserved-module run: 93 files, 842 passed, then the strategy-signals isolation test was updated and re-run successfully
- Full `npm test`: 159 files passed, 1475 tests passed, 1 timeout in `tests/oanda-h1-h4-alignment.test.ts` during the full-suite run. Isolated re-run of that file passed, 8/8. That timeout is the known full-suite load pattern and is not caused by this cleanup.

Dashboard regression:

- `/api/demo-planning` returns 404
- `/api/demo-signal` returns 200
- `/api/operations` returns 200 with `orderAuthorized=false` and halt `fail_closed`
- `POST /api/order` returns 403
- `/api/oanda-readiness`, `/api/trader-paperbroker`, and `/api/trader-paperreadiness` return 200

Browser verification on `http://127.0.0.1:8787`:

- Demo planning is absent from the nav
- Overview, Demo signal, OANDA readiness, PaperSim, PaperBroker, PaperValidation, and PaperReadiness still render
- No order submit control is present on those pages

## Safety confirmation

- No broker order was submitted
- Paper execution was not enabled
- Live execution was not enabled
- `orderAuthorized` remains false
- PaperBroker submission remains disabled (`TRADER_PAPER_ORDER_SUBMISSION_ENABLED = false`, live PaperBroker payload `submissionEnabled=false`)
- `PRACTICE_ORDER_NETWORK_ENABLED` remains `false`
- Forex/OANDA safety flags were not altered
- The emergency halt remains `fail_closed`
- Datasets and historical records were not deleted
- `.env` and Alpaca credentials were not changed
- Changes were not committed or pushed
- Phase 49 implementation and Phase 50 were not started
