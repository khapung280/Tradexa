# PHASE 30A — Targeted OANDA H1 Candle Synchronization

Run window: 2026-12-21 15:00:09–15:00:45 UTC.  
Scope: append only the two missing completed EUR/USD Practice H1 candles, then re-evaluate the production signal.  
No order was submitted. Execution stayed disabled. The emergency halt was not cleared. Provider, cutover, strategies, classifier, risk limits, H4 ledger rows, and other instrument ledgers were not changed. Credential values and account identifiers are omitted.

## Verdict

**SYNCHRONIZED_TWO_H1 / NO_CONFIRMED_SIGNAL**

The two expected H1 opens were absent, complete on OANDA Practice, and appended exactly once. The historical prefix is unchanged. The production classifier returned `NO VALID SIGNAL` / `no_entries`. `signalEligible` remains false.

## 1. Preflight ledger state

Preflight clock: `2026-12-21T15:00:09.659Z`.

| Check | Result |
| --- | --- |
| `OANDA_ENVIRONMENT` | `practice` |
| `OANDA_MARKET_DATA_ENABLED` | `true` |
| Practice config | accepted |
| Active provider | `jforex` |
| OANDA status | `configured_not_active` |
| Cutover | `not_approved` |
| Ledger path | `output/oanda-practice-candles/eurusd-bid.jsonl` |
| Size | 477351 bytes |
| SHA-256 | `0c76258f56816011ee758f0842c197eb6bb2143b707e33aec0848519fd30f388` |
| Historical prefix hash | same as the full-file hash before append |
| Records | 1059 |
| H1 accepted bars | 547 |
| H4 accepted bars | 512 |
| Latest stored H1 open / close | `2026-12-21T11:00:00.000Z` / `2026-12-21T12:00:00.000Z` |
| Latest stored H4 open / close | `2026-12-21T08:00:00.000Z` / `2026-12-21T12:00:00.000Z` |
| H1 closed-series check | passed |
| H4 closed-series check | passed |
| `2026-12-21T12:00:00.000Z` present | false |
| `2026-12-21T13:00:00.000Z` present | false |

Neither expected candle was already in the ledger, so neither was skipped as a duplicate.

## 2. Broker completion verification

Read-only Practice H1 candle GETs, BID, `EUR_USD`, confirmed both target bars before any write:

| Open | Close | Ledger | Broker fetch | Complete | Closed by clock |
| --- | --- | --- | --- | --- | --- |
| `2026-12-21T12:00:00.000Z` | `2026-12-21T13:00:00.000Z` | absent | ok, 1 candle | true | true |
| `2026-12-21T13:00:00.000Z` | `2026-12-21T14:00:00.000Z` | absent | ok, 1 candle | true | true |

At preflight the clock was already `15:00:09Z`, so the later H1 open `2026-12-21T14:00:00.000Z` had also completed on the broker. That bar was outside this phase and was not retrieved for writing.

H4 `2026-12-21T12:00:00.000Z` was still forming until `16:00Z`. No H4 GET was made during collection.

## 3. Exact candles retrieved

Collection clock: `2026-12-21T15:00:44.166Z`.

`collectOandaForwardCandles()` was not invoked. That runner appends every completed H1 after the latest stored open, and any newly completed H4. At collection time it would have appended H1 `12:00Z`, `13:00Z`, and `14:00Z`. This phase allowed only the two specified H1 opens.

The same validated functions used by that runner were used instead, limited to the two H1 windows:

- `fetchPracticeCandles()` for Practice REST BID H1
- `parseOandaCandle()` / `evaluateForwardStep()` before any write
- `appendOandaCandle()` with `acquisition: "forward_rest"`

Both candles were validated before either write. Incomplete candles, duplicates, gaps, and out-of-order steps would have aborted with no write.

| Open | Close | Complete | Volume | Bid O | Bid H | Bid L | Bid C | Source |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| `2026-12-21T12:00:00.000Z` | `2026-12-21T13:00:00.000Z` | true | 3869 | 1.07054 | 1.07092 | 1.07023 | 1.07089 | `oanda_rest_candle` |
| `2026-12-21T13:00:00.000Z` | `2026-12-21T14:00:00.000Z` | true | 5760 | 1.07090 | 1.07122 | 1.06971 | 1.07095 | `oanda_rest_candle` |

Transport issued exactly two Practice candle GETs, both H1. No H4, M1, other instrument, order, trade, or position path was requested. No scheduler or background monitor was started.

Both appends returned `duplicate: false` and `continuity: "contiguous"` on epoch `oanda-H1-1795021200000`.

## 4. Before/after ledger hashes and sizes

| | Bytes | SHA-256 | Records | H1 | H4 |
| --- | ---: | --- | ---: | ---: | ---: |
| Before | 477351 | `0c76258f56816011ee758f0842c197eb6bb2143b707e33aec0848519fd30f388` | 1059 | 547 | 512 |
| After | 478246 | `bac21ef27ace71065686f6675070f577f29675d22d9b7a628cdf2bcb635e66a2` | 1061 | 549 | 512 |

Latest H1 after sync: `2026-12-21T13:00:00.000Z`.  
Latest H4 after sync: `2026-12-21T08:00:00.000Z`.  
H1 `2026-12-21T14:00:00.000Z` is not in the ledger.

Other Practice pair ledgers and the JForex EUR/USD ledger kept their Phase 29 hashes.

## 5. Historical prefix integrity

The original 477351 bytes remain the prefix of the new file.

| Check | Result |
| --- | --- |
| Prefix bytes equal original file | true |
| Prefix SHA-256 | `0c76258f56816011ee758f0842c197eb6bb2143b707e33aec0848519fd30f388` |
| `12:00Z` count | 1 |
| `13:00Z` count | 1 |
| H1 closed-series check after append | passed |
| H4 closed-series check after append | passed |
| Gaps or duplicates introduced | none |
| Chronological H1 order | preserved; `11:00Z` → `12:00Z` → `13:00Z` |

## 6. Updated production signal results

Evaluation clock: `2026-12-21T15:00:45.832Z`.  
`readOandaSignalReport()` used completed candles only. H4 was aligned to the latest H1 close `2026-12-21T14:00:00.000Z`. The stored H4 `08:00Z` closes at `12:00Z`, which is not after that H1 close, so alignment kept H4 `08:00Z`. Strategy logic and thresholds were not changed.

| Strategy | H1 `2026-12-21T13:00Z` | Aligned H4 `2026-12-21T08:00Z` |
| --- | --- | --- |
| EMA_CROSSOVER | NO_SIGNAL / hold | NO_SIGNAL / hold |
| EMA_TREND | NO_SIGNAL / flat | NO_SIGNAL / flat |
| RSI | NO_SIGNAL / hold | NO_SIGNAL / hold |
| MACD | NO_SIGNAL / hold | NO_SIGNAL / hold |
| EMA_RSI | NO_SIGNAL / hold | NO_SIGNAL / hold |

| Field | Value |
| --- | --- |
| Buy / sell / no-signal counts | 0 / 0 / 10 |
| Unique buy strategies | none |
| Unique sell strategies | none |
| Timeframe alignment | agreement |
| Classifier verdict | `NO VALID SIGNAL` |
| Rejection reason | `no_entries` |
| Final status | `NO_CONFIRMED_SIGNAL` |
| Evidence | `EVIDENCE_VALID` |
| Dataset ready | true |
| `signalEligible` | false |
| Eligibility reason | `oanda_signal_not_authorized` |

## 7. Test results

```
npx vitest run tests/oanda-forward-collector.test.ts tests/oanda-h1-h4-alignment.test.ts tests/oanda-signal-report.test.ts tests/oanda-decision-aggregate.test.ts tests/oanda-candidate-evidence.test.ts tests/oanda-practice-execution.test.ts
```

Result: 6 files, 32 tests, passed.

```
npx tsc --noEmit
```

Exit code 0.

Protected source hashes unchanged:

| File | SHA-256 |
| --- | --- |
| `src/backtest/strategies.ts` | `54e224089e00a60e93d0ff0bfa1ed13c78af023be063dbf55051761d40f17123` |
| `src/jforex/liveCandles.ts` | `a3b9a782b792ac8a00fd6d6e241714e47b44a440c04fb57975cdc83d74cb32f7` |
| `src/analysis/indicators.ts` | `06d54f7141884ca44ea158827f6cc058f8cbe0bce5be27f45c3531cae6cac4a8` |
| `src/risk/limits.ts` | `bc044d4454bac3c7baa7f1f2657b3ba747b2b3e976fb299f1cb462eb9eee9a62` |
| `src/risk/calculate.ts` | `03def1e19cb0562c6bae9117066f4433ce0d8d84948417d7a3ed426222053d2e` |
| `src/oanda/practiceExecution.ts` | `665d64e5ab481f8939f5c0df4ccc7c26d7b21aa88ef157a7f9ffb54a52509f67` |

Risk limits remain 2% / 2 lots / daily loss 100.

## 8. Safety gates and order transport

| Gate | State |
| --- | --- |
| Emergency halt | `fail_closed` |
| Active provider | `jforex` |
| Cutover | `not_approved` |
| `ordersEnabled` | false |
| `orderAuthorized` | false |
| `executionAvailable` | false |
| `liveTradingEnabled` | false |
| `signalEligible` | false |
| Practice order network | false |
| `submitPracticeOrder()` | `EXECUTION_DISABLED` |
| Order transport calls | 0 |

Phase 30A stops here. No order was placed. No later phase was started.
