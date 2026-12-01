# Readiness adapter input trust-boundary audit

Audit time: 2026-11-21T03:25Z.

Executive verdict: **PASS** for the adapter-to-readiness boundary.

No adapter payload, raw candle array, caller-built object, type assertion, JSON copy, or database-shaped record can reach strategy evaluation or live readiness unless `verifyCandleDataset` accepts it. The existing verifier still cannot establish genuine live provenance, and this audit did not create any. Stage 2B remains **NOT READY**. The recorded snapshot remains **NO VALID SIGNAL**. `ready=YES` in the native readiness report is a protected dataset marker, not broker readiness.

GENUINE LIVE PROVENANCE: **NOT AVAILABLE**. Broker session, order path, and live-data verification: **NOT PERFORMED**.

## Repository state

Branch `main`. The working tree was already dirty. Tracked dashboard and decision files were left untouched. `src/jforex/` and `docs/` were already untracked. No commit, push, merge, or deployment.

## Adapter-to-readiness data flow

1. The Java adapter stamps `ClosedBarSeries.SOURCE_LABEL` (`untrusted_adapter_label`) onto `LiveBars.sourceLabel`. `ProtocolServer` sends `sourceLabel`, `h1Candles`, and `h4Candles`. It does not send a trusted `provenance` field.
2. `readAdapterBarMetadata` copies `sourceLabel`, or a legacy `provenance` string, into informational text and sets trusted provenance to `null`.
3. `readBars` stores that text plus the raw candle strings on `DemoClosedBars`. `getClosedBars` returns that object. No production caller parses those strings into `evaluateSignalReadiness`.
4. `parseLiveCandles` can split an encoded string into numbers. It has no production caller and does not verify provenance.
5. `demoPlanningDiagnostics` calls `evaluateSignalReadiness` with `dataset: null`. That returns `candles_not_supplied` and does not evaluate a strategy.
6. `evaluateSignalReadiness` passes any non-null dataset through `openAdapterDatasetForReadiness`. That function calls `verifyCandleDataset` on the payload itself. It does not parse candle strings, does not unwrap a nested dataset, and does not treat `sourceLabel` as provenance.
7. Verification failure returns `STANDBY_NO_VALID_SIGNAL` with `provenance_unverified` before `evaluateVerifiedBars`.
8. A verified historical, backtest, mock, or fixture dataset can still be evaluated. Readiness then stops at `wrong_provenance` because the classification is not `DUKASCOPY_LIVE`. No signal id is created.
9. `evaluateVerifiedBars` and `evaluateClosedStrategies` call `verifyCandleDataset` again. A raw array or a provenance string produces `INSUFFICIENT DATA`, `wrong_provenance`, and an empty decision list.
10. The later live-promotion branch in `evaluateSignalReadiness` remains unreachable: `verifyCandleDataset` rejects classification `DUKASCOPY_LIVE`.

## Input inventory

| Input | Origin | Runtime type | Caller-controlled | Adapter | Persisted or reconstructed | Passes `verifyCandleDataset` | Security-sensitive |
|---|---|---|---|---|---|---|---|
| `sourceLabel` / legacy `provenance` | Java payload or caller JSON | string | Yes | Yes | Only as text if a caller stores the message | No | No. Display text only |
| `h1Candles` / `h4Candles` | Java payload | string | Yes | Yes | Not written to the production ledger by this path | No. Strings are not parsed into a dataset | No, while they stay strings |
| `DemoClosedBars` | `readBars` | object | The strings are | Yes | Not a dataset | No | No production readiness consumer |
| Raw `LiveCandle[]` | Caller or `parseLiveCandles` | array | Yes | Only if a caller parses the string | Not a brand | Rejected | Cannot enter strategy or readiness |
| Nested provenance object | Caller JSON | object | Yes | Can be embedded | JSON can preserve the text | Rejected. Nested objects are not unwrapped | Cannot grant trust |
| Caller-built dataset fields | Caller | object | Yes | No | Can be stored as a row | Rejected without the private brand | Cannot grant trust |
| Type assertion | Compile time | erased | Yes | No | No | Rejected at runtime | Cannot grant trust |
| JSON copy of a sealed fixture | `JSON.parse` | object | Yes | No | Yes | Rejected. The private symbol is not serialized | Cannot grant trust |
| Sealed historical, backtest, mock, or fixture dataset | `sealObservedDataset` | branded object | The lineage argument is limited to those four | No | The brand exists only in the current process | Yes, as that non-live classification | Strategy may run. Live readiness stays standby |
| Dashboard diagnostics dataset | `demoPlanningDiagnostics` | `null` | No | No | No | Not applicable | `candles_not_supplied` |
| `DUKASCOPY_LIVE` classification | Caller | string | Yes | The adapter no longer emits it | A row can contain the characters | Rejected even if the brand and digest were copied | Cannot grant trust |

No production database column stores the adapter label. A reconstructed row is an ordinary object.

## Bypass paths

Two public functions could evaluate candles without the verifier:

- `evaluateVerifiedBars` accepted raw hourly and four-hour arrays. Readiness called it only after verification, but any caller could pass adapter candles directly and receive a strategy verdict.
- `evaluateClosedStrategies` accepted raw arrays plus a provenance string. `validateLiveClosedBars` already emptied those arrays, so it did not produce a candidate, but the function never called `verifyCandleDataset`.

No production path was found that feeds `h1Candles` or `h4Candles` into readiness. The dashboard does not. Direct calls to the two functions were still bypasses of the required boundary, so both now refuse to evaluate unless `verifyCandleDataset` accepts a dataset.

These paths were checked and do not bypass the verifier:

- `validateLiveClosedBars` ignores its arguments and returns `wrong_provenance`.
- `validateClosedBarStructure` remains structural only. A `valid` result is not provenance.
- A caller-supplied decision list cannot create a signal. Readiness recomputes decisions from the verified dataset and returns `forged_signal` on a mismatch.
- Spreading a sealed object and changing OHLC, instrument, or timeframe fails the digest or the explicit field check.

## `verifyCandleDataset` enforcement

The verifier is unchanged. It requires the private `Symbol` brand, a non-live lineage, EURUSD, H1, H4, a null ingestion run id, matching endpoints, and a matching content digest. `DUKASCOPY_LIVE` is rejected even when the brand is copied.

`openAdapterDatasetForReadiness` is an intake wrapper, not a new trust mechanism. It returns a dataset only when that existing verifier accepts the exact payload. The returned `sourceLabel` is not read by readiness.

`sealObservedDataset` still accepts only `historical_file`, `backtest`, `mock`, and `fixture`. It does not mint live provenance.

## Files changed

- `src/jforex/candleProvenance.ts`
- `src/jforex/liveCandles.ts`
- `src/jforex/signalReadiness.ts`
- `tests/jforex-readiness-fixture.ts`
- `tests/jforex-candle-provenance.test.ts`
- `tests/jforex-readiness-adapter-input.test.ts`
- `docs/phase-10/readiness-adapter-input-trust-boundary-audit.md`

No Java file changed. Historical datasets, the ledger, the scheduler, the native session, `.env`, and the production database were not modified.

## Fail-closed behavior

Before this change, `evaluateSignalReadiness` already returned `provenance_unverified` before strategy evaluation when verification failed. `evaluateVerifiedBars` did not. A raw array could produce a strategy verdict with no dataset check. `evaluateClosedStrategies` fail-closed only because the live-bar validator discarded its candles.

After this change, verification failure in all three functions returns before indicator evaluation. The readiness result is `STANDBY_NO_VALID_SIGNAL` with `provenance_unverified`. There is no fallback to `sourceLabel`, no reinterpretation as live, and no signal candidate. A verified non-live dataset still evaluates and then stays standby with `wrong_provenance`.

Execution flags stay false. Emergency halt stays `fail_closed`.

## Adversarial test matrix

The tests call `verifyCandleDataset`, `openAdapterDatasetForReadiness`, `evaluateVerifiedBars`, `evaluateClosedStrategies`, and `evaluateSignalReadiness`. No trusted live object was constructed.

| Case | Verification | Strategy evaluation | Signal candidate | Readiness | Execution flags |
|---|---|---|---|---|---|
| 1. Raw adapter candle array | Null | No | No | Standby, `provenance_unverified` | Unchanged, false |
| 2. `sourceLabel = untrusted_adapter_label` | Null. Label is text only | No | No | Standby, `provenance_unverified` | Unchanged, false |
| 3. Legacy `provenance = DUKASCOPY_LIVE` | Null. Label is text only | No | No | Standby, `provenance_unverified` | Unchanged, false |
| 4. Nested forged provenance | Null. Nested object is not unwrapped | No | No | Standby, `provenance_unverified` | Unchanged, false |
| 5. Caller-created dataset fields | Null. No runtime brand | No | No | Standby, `provenance_unverified` | Unchanged, false |
| 6. Type assertion | Null at runtime | No | No | Standby, `provenance_unverified` | Unchanged, false |
| 7. JSON round trip of a sealed fixture | Original verifies as `FIXTURE`. Parsed copy is null | No for the copy | No | Standby, `provenance_unverified` | Unchanged, false |
| 8. Database-shaped row | Null | No | No | Standby, `provenance_unverified` | Unchanged, false |
| 9. OHLC changed after sealing | Null | No | No | Standby, `provenance_unverified` | Unchanged, false |
| 10. Instrument changed after sealing | Null | No | No | Standby, `provenance_unverified` | Unchanged, false |
| 11. Timeframe changed after sealing | Null | No | No | Standby, `provenance_unverified` | Unchanged, false |
| 12. Historical seal passed to readiness | Verified as `DUKASCOPY_HISTORICAL` | Yes, non-live | No | Standby, `wrong_provenance` | Unchanged, false |
| 13. Fixture seal passed to readiness | Verified as `FIXTURE` | Yes, non-live | No | Standby, `wrong_provenance` | Unchanged, false |
| 14. Mock seal passed to readiness | Verified as `MOCK` | Yes, non-live | No | Standby, `wrong_provenance` | Unchanged, false |
| 15. Backtest seal passed to readiness | Verified as `BACKTEST` | Yes, non-live | No | Standby, `wrong_provenance` | Unchanged, false |
| 16. Structurally valid bars, no live provenance | Structure `valid`. Dataset verification null | No on the readiness path | No | Standby, `provenance_unverified` | Unchanged, false |
| 17. Missing candles | Null. Structure reports `missing_bars` | No | No | Standby, `provenance_unverified` | Unchanged, false |
| 18. Duplicate candles | Null. Structure reports `duplicate` | No | No | Standby, `provenance_unverified` | Unchanged, false |
| 19. Out-of-order candles | Null. Structure reports `out_of_order` | No | No | Standby, `provenance_unverified` | Unchanged, false |
| 20. Existing fixture on its non-live path | Verified as `FIXTURE` | Yes, non-live | No | Standby, `wrong_provenance` | Unchanged, false |

A verified live dataset was not tested because none exists. Creating one would have minted trust this audit forbids.

## Verification

Focused run: `tests/jforex-readiness-adapter-input.test.ts`, `tests/jforex-candle-provenance.test.ts`, `tests/jforex-adapter-label-isolation.test.ts`, `tests/jforex-live-candles.test.ts`, `tests/jforex-signal-pipeline.test.ts`, and `tests/jforex-signal-readiness.test.ts`. 6 files, 43 tests, passed.

Full suite: 55 files, 503 tests, passed.

`npx tsc --noEmit` passed. `npm run build` passed.

Java compilation: **NOT PERFORMED**. No Java source changed.

Broker-connected tests, JForex startup, downloader jobs, live subscriptions, and order tests: **NOT PERFORMED**.

## Protected hashes

- M1 ledger `services/dukascopy-downloader/output/EURUSD_M1_3y_production/EURUSD_M1_3y.ledger.properties`: `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler `services/dukascopy-downloader/output/EURUSD_M1_3y_production/EURUSD_M1_3y.scheduler.properties`: `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session `services/dukascopy-downloader/output/EURUSD_native_timeframes_3y/session.properties`: `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`

`services/dukascopy-downloader/output/EURUSD_native_timeframes_3y/readiness-report.txt` still begins `ready=YES`. That line was not changed.

## Remaining limitations

`verifyCandleDataset` cannot prove that candles came from a Dukascopy session. The inspected JForex API does not sign bars, and this audit did not connect. The live branch after the classification check is unreachable. Dashboard diagnostics still supplies no dataset, so the running product path remains `candles_not_supplied` when that process is started. This pass does not make Tradexa live-ready and does not verify live market data.

## Safety confirmation

No broker session was started. `IClient.connect`, `IClient.start`, strategy startup, market subscription, and `IEngine.submitOrder` were not called. No authorization id was created. `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled` remain false. Emergency halt remains `fail_closed`. `.env`, historical datasets, the production ledger, the scheduler, and the native session were not modified. The dashboard was not restarted.

## Next task

Review the unreachable `DUKASCOPY_LIVE` branch in `evaluateSignalReadiness` and decide whether to leave it as dead fail-closed code. Do not add a sealer, do not parse adapter candle strings into readiness, and do not connect to the broker.
