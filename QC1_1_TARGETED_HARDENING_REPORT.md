# QC1.1 — Targeted Safety Hardening

Date: 2026-12-19
Repository: `E:\Tradexa-main`
Source audit: `QC1_LEGACY_PROVIDER_INTEGRITY_REPORT.md`

QC1.1 addressed only the three confirmed QC1 issues named in the task. Forex and Stock strategies, risk limits, provider selection, execution flags, collectors, brokers, and candle stores were not changed. QuantConnect / LEAN was not installed.

## 1. Findings and root causes

### Task 1 — OANDA readiness authorization boundary

`evaluateOandaReadiness()` is called only from `tests/oanda-signal-adapter.test.ts`. Production dashboard readiness uses `readOandaSignalReport()` and `buildPracticeReadinessReport()`, which already keep `signalEligible: false`.

The function still had a caller-controlled seam:

1. Dataset, provenance, and series checks ran first.
2. `oandaGenuineSignalStatus()` always returns `eligible: false`.
3. If the caller passed `signalAuthorized: true`, the function then returned `signalEligible: true` and `reason: "oanda_dataset_ready"`.

Caller input alone could therefore mint signal eligibility after the dataset looked ready. That bypassed the fail-closed genuine-signal gate. It did not enable orders, but it violated the standing rule that `signalEligible` stays false.

Required conditions for a ready dataset remain:

- active provider `jforex`
- cutover `not_approved`
- readable OANDA series
- mapped closed H1 and H4 bars
- warmup counts

Signal eligibility now also requires the internal genuine-signal gate. That gate remains false, so caller authorization cannot produce `signalEligible: true`.

### Task 2 — Stock database path guard

`assertStockDatabasePath()` is the only stock-store path guard. `StockMarketStore` calls it in the constructor. Dashboard, Time Machine inventory, and stock tests open the store through that constructor.

The old guard rejected only paths ending in `/tradexa.db`. It did not reject:

- `tradexa-demo.db`
- bare `tradexa.db`
- mixed separators or `..` aliases
- other non-stock filenames

The canonical stock database is `data/tradexa-stocks.db`. Tests open temporary files named `tradexa-stocks.db`. `:memory:` remains allowed because the store constructor already special-cases it.

### Task 3 — Stock Time Machine fixture timeout

The failing test `replays all five setup types from fixtures` timed out at 20 seconds and took about 23 seconds. Assertions and fixture coverage were not the cause.

Root cause was actual replay cost:

- `dailyCompleteMs()` scanned up to 2,000 one-minute steps per daily bar.
- Each `dailyBarComplete()` call invoked `newYorkParts()` twice.
- `newYorkParts()` constructed a new `Intl.DateTimeFormat` on every call.

Measured on this machine: 20,000 uncached formatter constructions took 1,405 ms; 20,000 cached `formatToParts` calls took 64 ms.

The five-setup fixture runs several daily-only replays, so the linear New York clock scan dominated the 23-second runtime.

## 2. Exact files changed

| File | Reason |
| --- | --- |
| `src/oanda/eligibility.ts` | Caller authorization can no longer set `signalEligible: true`. Invalid authorization input is rejected. Execution and provider flags stay closed. |
| `tests/oanda-signal-adapter.test.ts` | Replaced the old expectation that `signalAuthorized: true` enables eligibility. Added unauthorized, missing, invalid, and incomplete-dataset cases. |
| `src/stocks/storage/store.ts` | Stock opens now require basename `tradexa-stocks.db`, except `:memory:`. Forex and DEMO database paths and aliases are rejected. |
| `tests/stock-data-foundation.test.ts` | Added allowed and rejected path cases, including `tradexa-demo.db` and traversal aliases. |
| `src/stocks/data/time.ts` | Reused one `Intl.DateTimeFormat` for New York parts. Behavior is unchanged. |
| `src/stocks/timemachine/replay.ts` | Replaced the 2,000-step daily-close scan with a binary search over the same minute range. |
| `QC1_1_TARGETED_HARDENING_REPORT.md` | This report. |

No database file was moved, renamed, or rewritten. Stock candle count remains 0.

## 3. Tests and results

### Before QC1.1

QC1 full suite:

- 1,094 passed, 2 failed
- `tests/jforex-demo-signal-panel.test.ts` sell-candidate case timed out at 5,000 ms under full-suite load and passed in isolation
- `tests/stock-timemachine.test.ts` five-setup replay timed out at 20,000 ms, including isolated re-runs of about 23 seconds

### After QC1.1

Focused tests:

```
npx vitest run tests/oanda-signal-adapter.test.ts tests/stock-data-foundation.test.ts tests/stock-timemachine.test.ts
```

- 3 files, 33 tests, all passed
- Duration 773 ms
- The five-setup Time Machine replay is now inside the existing 20-second limit without weaker assertions or reduced coverage

Relevant stock and OANDA suites:

```
npx vitest run tests/stock-*.test.ts tests/oanda-signal-adapter.test.ts tests/oanda-signal-api.test.ts tests/oanda-signal-report.test.ts tests/oanda-practice-readiness-report.test.ts
```

- 13 files, 120 tests, all passed

Typecheck:

```
npx tsc --noEmit
```

- Passed

Full suite, two runs:

- 1,096 passed, 1 failed, 1,097 tests
- The remaining failure is the pre-existing DEMO signal-panel sell-candidate timeout at 5,000 ms under full-suite load
- Isolated re-run of `tests/jforex-demo-signal-panel.test.ts` passed
- The Time Machine timeout did not recur

## 4. Remaining warnings

1. `tests/jforex-demo-signal-panel.test.ts` can still exceed its 5-second timeout during a full-suite run. Isolated execution passes. QC1.1 did not change that Forex test.
2. DEMO strategy candles remain stale from QC1. The collector was not started.
3. The working tree remains dirty from earlier phases.
4. `.gitignore` contains `data/`, and Git currently reports `src/stocks/data/time.ts` as ignored by that rule. QC1.1 did not change `.gitignore`.
5. Dashboard tests that point at a missing non-canonical path such as `no-stock-db.db` still work because the file is absent and the store is not opened. An existing file with a non-`tradexa-stocks.db` name is now rejected.

## 5. Execution safety verification

| Gate | After QC1.1 |
| --- | --- |
| `activeProvider` | `jforex` |
| `cutover` | `not_approved` |
| `ordersEnabled` | `false` |
| `orderAuthorized` | `false` |
| `executionAvailable` | `false` |
| `liveTrading` / `liveTradingEnabled` | `false` |
| `signalEligible` from `evaluateOandaReadiness()` | always `false` |
| `PRACTICE_ORDER_NETWORK_ENABLED` | `false` |
| `STOCK_PAPER_ORDER_SUBMISSION_ENABLED` | `false` |
| `STOCK_BROKER_EXECUTION_ENABLED` | `false` |

Unchanged QC0 / QC1 hashes:

| File | SHA-256 |
| --- | --- |
| `src/backtest/strategies.ts` | `54E224089E00A60E93D0FF0BFA1ED13C78AF023BE063DBF55051761D40F17123` |
| `src/risk/limits.ts` | `BC044D4454BAC3C7BAA7F1F2657B3BA747B2B3E976FB299F1CB462EB9EEE9A62` |
| `src/oanda/practiceOrder.ts` | `6AFA4CBE3D608286B3F63F8031800A43B75D6F7516B2AF019434EED6EEA57062` |
| `src/oanda/practiceExecution.ts` | `665D64E5AB481F8939F5C0DF4CCC7C26D7B21AA88EF157A7F9FFB54A52509F67` |
| `src/stocks/scanner/types.ts` | `834B3A205ED3771E198F5B4B4A7EF76ABBBFDDE1B19004DACD2C32F74EDA5125` |
| `src/stocks/scanner/scan.ts` | `8C9C623A85F43D797DA361F89F849B93DE35A207862D421C11A947F8B5A56F15` |
| `src/stocks/risk/manager.ts` | `D003C06A9EA3549D3C7C6E22314360BF9435A35EC96D7D4F3AC54F0823AEE06F` |
| `src/stocks/broker/alpaca/types.ts` | `2AC0ADB241D86303A75C19E204F602A2093A7E704AF0D7A7DCAB1297D4D118F1` |
| `src/stocks/broker/alpaca/submit.ts` | `E11F6160D8CD49B62C7A086F47E49156F775A53AA26DF539199A1DAFDC7B7D64` |
| `src/oanda/marketData.ts` | `2D776DC17A3449F0130197F206B0FFC4FC870095FE471A05E9C443885AFDCBE2` |

Database separation after the change:

- `data/tradexa.db` still has Forex chat tables only
- `data/tradexa-demo.db` still has DEMO execution tables only
- `data/tradexa-stocks.db` still has `stock_*` tables only

No collector was started. No broker was connected. No order was submitted. No candle was downloaded or appended.

## 6. Final verdict

**PASS WITH WARNINGS**

The three QC1.1 tasks are complete:

- Caller-supplied OANDA authorization can no longer produce `signalEligible: true`.
- The stock store rejects Forex and DEMO database paths and accepts the canonical stock database name.
- The Time Machine fixture timeout was a real performance problem and now passes without weaker assertions.

Warnings remain for the unrelated DEMO signal-panel full-suite timeout, stale DEMO candles, the dirty working tree, and the `data/` gitignore rule covering `src/stocks/data/`.

QC1.1 stops here. Wait for human review.
