# Unreachable live-promotion branch audit

Audit time: 2026-11-21T03:40Z.

Executive verdict: **PASS** for removal of the unreachable live-promotion branch.

This is a code-level reachability result. It is not broker verification, not live-data verification, and not trading readiness. Stage 2B remains **NOT READY**. The recorded production snapshot remains **NO VALID SIGNAL**.

## Branch and function

Repository `E:\Tradexa-main`, branch `main`.

The audited function is `evaluateSignalReadiness` in `src/jforex/signalReadiness.ts`. The removed code was the block that returned `SIGNAL_CANDIDATE`, `PREVIEW_REQUIRED`, `PREFLIGHT_BLOCKED`, or `READINESS_REVIEW_REQUIRED` after a verified dataset had classification `DUKASCOPY_LIVE`.

The only production caller is `demoPlanningDiagnostics` in `src/jforex/execution/diagnostics.ts`. It passes `dataset: null`.

## Reachability proof

`verifyCandleDataset` accepts a dataset only when all of these hold:

- The value is a non-array object.
- It carries the module-private `datasetBrand` symbol set to `true`.
- `classification` is not `DUKASCOPY_LIVE`.
- `lineage` is `historical_file`, `backtest`, `mock`, or `fixture`.
- `classification` equals the lineage map: `DUKASCOPY_HISTORICAL`, `BACKTEST`, `MOCK`, or `FIXTURE`.
- Instrument is `EURUSD`, timeframes are `H1` and `H4`, `ingestionRunId` is null, endpoints match, and the content digest matches.

`sealObservedDataset` assigns classification only from that four-entry map. A caller-supplied lineage of `DUKASCOPY_LIVE` fails `isLineage` and returns null. No public or internal function mints a verifier-accepted live dataset.

`openAdapterDatasetForReadiness` returns `verifyCandleDataset(payload)` or null. It does not parse candle strings and does not unwrap nested metadata. `evaluateSignalReadiness` uses that result as `verified`.

The old promotion block ran only when `verified.classification === "DUKASCOPY_LIVE"`. The verifier returns null for that classification before it can return the object, including when a caller copies the private symbol with `Object.getOwnPropertySymbols` and spreads it onto a forged live object. A string, type assertion, JSON copy, raw array, adapter `sourceLabel`, legacy `provenance` field, or database-shaped row cannot satisfy the brand and classification checks together.

Therefore no production caller, and no caller-controlled input that stays inside the current verifier, can reach the promotion block. The branch was dead code.

A verified historical, backtest, mock, or fixture dataset can still reach strategy evaluation. If the strategy is not a candidate, readiness returns the existing standby reason, including `standing_ema_not_crossover`. If it is a candidate, readiness returns `wrong_provenance` and does not create a signal.

## Trust boundary

The verifier was not changed. Structural validation in `validateClosedBarStructure` was not changed. Non-live strategy evaluation through `evaluateVerifiedBars` remains available only after verification. Gemini still adds `gemini_cannot_create_signal` and cannot create a signal. Adapter labels remain untrusted text.

The exported readiness state names still include `SIGNAL_CANDIDATE`, `PREFLIGHT_BLOCKED`, `PREVIEW_REQUIRED`, and `READINESS_REVIEW_REQUIRED`, so tests can assert those names did not occur. `evaluateSignalReadiness` no longer has a return path for them. Every return is `STANDBY_NO_VALID_SIGNAL`, with `signal` and `signalId` null.

## Removal

Removal was safe and was performed. The deleted code built a signal, hashed a signal id, and returned the four promotion states. `signalIdentity`, `closedTimes`, and the signal constructor were used only by that block, so they were removed with it. The `createHash` import left with `signalIdentity`.

The reachable `wrong_provenance` return remains. When a verified non-live dataset is a strategy candidate and preflight was requested, the existing preflight, preview, and planning reason codes are still collected and the result stays standby. That preserves the current non-live reason-code behavior.

## Files changed

- `src/jforex/signalReadiness.ts` — removed the unreachable promotion returns and the helpers that only those returns used.
- `tests/jforex-live-promotion-branch.test.ts` — adversarial proof that promotion states are not produced.
- `docs/phase-10/unreachable-live-promotion-branch-audit.md` — this report.

No other module was edited. `.env`, historical candles, SQLite databases, the M1 ledger, the scheduler, and the native session were not edited.

## Regression tests

`tests/jforex-live-promotion-branch.test.ts` covers:

- A `DUKASCOPY_LIVE` string and an object that copies the private brand symbol.
- Adapter metadata, a raw candle array, a type assertion, and a JSON round trip of a sealed fixture.
- Historical, mock, fixture, and backtest seals: strategy evaluation still returns `SELL CANDIDATE` for the existing fixture, and readiness stays standby with `wrong_provenance`.
- A standing EMA trend stays `NO VALID SIGNAL` with `standing_ema_not_crossover` and is not promoted.
- A missing dataset, a Gemini buy recommendation, a rejected live lineage, and a malformed object stay fail-closed.
- Execution flags stay false and emergency halt stays `fail_closed`.

## Validation

Focused run: `tests/jforex-live-promotion-branch.test.ts`, `tests/jforex-readiness-adapter-input.test.ts`, `tests/jforex-signal-readiness.test.ts`, `tests/jforex-signal-pipeline.test.ts`, `tests/jforex-candle-provenance.test.ts`, and `tests/jforex-readiness-trust-boundary.test.ts`. 6 files, 64 tests, passed.

Full suite: 56 files, 508 tests, passed.

`npx tsc --noEmit` passed. `npm run build` passed.

Java compilation: **NOT PERFORMED**. No Java source changed.

Broker-connected tests, JForex startup, downloader jobs, live subscriptions, and order tests: **NOT PERFORMED**.

## Protected hashes

Checked before the edit and again after validation:

- M1 ledger `services/dukascopy-downloader/output/EURUSD_M1_3y_production/EURUSD_M1_3y.ledger.properties`: `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler `services/dukascopy-downloader/output/EURUSD_M1_3y_production/EURUSD_M1_3y.scheduler.properties`: `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session `services/dukascopy-downloader/output/EURUSD_native_timeframes_3y/session.properties`: `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`

`readiness-report.txt` still begins `ready=YES`. That marker is dataset readiness, not broker readiness.

`git status --short` shows the same pre-existing tracked modifications. `.env` is not among them. The new test file is untracked. `src/jforex/` and `docs/` were already untracked. Nothing was committed, pushed, merged, or deployed.

## Safety confirmation

No broker session was started. `IClient.connect`, `startStrategy`, market subscription, downloader startup, and `IEngine.submitOrder` were not called. No order was prepared, authorized, or simulated. No authorization id was created. No live provenance was minted. `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled` remain false. Emergency halt remains `fail_closed`. The dashboard was not restarted.

## Remaining limitations

`verifyCandleDataset` still cannot prove Dukascopy session custody. No genuine live dataset exists, so a live candidate was not exercised and was not fabricated. Dashboard diagnostics still passes `dataset: null`, which remains `candles_not_supplied`. The state names for promotion remain in the exported union, but this function does not return them. Stage 2B remains **NOT READY**.

## Next task

Leave `demoPlanningDiagnostics` on `dataset: null`. Do not parse adapter candle strings into readiness, do not add a sealer, and do not connect to the broker.
