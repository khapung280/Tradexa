# PHASE 30C — Approved Practice Risk Policy Implementation

Run window: 2026-12-21 15:13 UTC.  
Scope: promote the approved ATR stop, target, and risk-budget policy into production OANDA Practice calculation, while leaving every execution and authorization gate closed.  
No order was submitted. Execution stayed disabled. The emergency halt was not cleared. Strategies, classifier, risk limits, provider, and cutover were not changed. No candle was collected. Credential values and account identifiers are omitted.

## Verdict

**APPROVED_CALCULATION_WIRED / TRADE_STILL_BLOCKED**

The approved policy is now the production Practice SL/TP and risk-budget calculation. With NAV USD 100,000 and zero daily realized loss, the effective risk budget is **USD 100**, not USD 1,000. The live classifier remains `NO_CONFIRMED_SIGNAL` / `no_entries`, so production stop and target stay unset. Technical calculation is not order authorization.

## 1. Policy implementation details

Approved production policy in `src/oanda/practiceStopTarget.ts`:

| Parameter | Value |
| --- | --- |
| ATR period | 14 completed H1 BID candles |
| Stop distance | 1.5 × ATR(14) |
| Target distance | 2R |
| Nominal per-trade risk | 1% of NAV |
| Absolute maximum risk | 2% of NAV, and the existing 2% of balance cap used by `calculateRisk` |
| Daily realized loss cap | USD 100, unchanged |

BUY entry uses the executable ask. SELL entry uses the executable bid. BUY stop is below entry and BUY target is above entry. SELL stop is above entry and SELL target is below entry. Prices are rounded on the EUR/USD 5-decimal grid so rounding never weakens the protective stop or pulls the target inside 2R: BUY stop floors, BUY target ceils, SELL stop ceils, SELL target floors.

Fail-closed rejects include missing direction, invalid or stale quote, off-grid prices, missing/short/invalid/incomplete candles, invalid or zero ATR, missing account data, unvalidated daily loss, daily loss at or above 100, and existing Practice risk failures.

The existing risk engine sizes from `balance × riskPercent / 100` and still rejects risk percent above 2, size above 2 lots, and realized daily loss at or above 100. It does not itself reduce a new trade to the remaining daily-loss budget. Production therefore computes the effective USD budget first, converts that budget to a balance-based risk percent, and passes the calculated stop, target, and reduced percent into the existing assessment. `src/risk/limits.ts` and `src/risk/calculate.ts` were not changed.

`src/oanda/shadowStopTarget.ts` now wraps the production calculator and remains unapproved. Dashboard readiness consumes `practiceStopTarget`, not shadow values.

## 2. Risk-budget calculation

Effective allowable risk is the minimum of:

- 1% NAV nominal risk budget
- remaining daily loss budget (`100 − realized daily loss`)
- existing 2% NAV maximum
- existing 2% balance cap used by `calculateRisk`
- any later stricter size, lot, or margin rejection from the existing engine

| Case | Nominal 1% NAV | Remaining daily | 2% cap used | Effective budget |
| --- | ---: | ---: | ---: | ---: |
| NAV 100,000, balance 100,000, daily loss 0 | 1,000 | 100 | 2,000 | **100** |
| NAV 100,000, balance 100,000, daily loss 40 | 1,000 | 60 | 2,000 | **60** |
| NAV 100,000, balance 4,000, daily loss 0 | 1,000 | 100 | 80 | **80** |
| NAV 100,000, balance 100,000, daily loss 100 | 1,000 | 0 | 2,000 | rejected `daily_loss_limit` |

The daily loss cap remains the stricter live limit. A USD 100,000 NAV with zero daily realized loss cannot produce more than USD 100 effective risk. The nominal 1% target does not raise or bypass that cap.

Live readiness at 2026-12-21T15:13:22Z:

| Field | Value |
| --- | --- |
| NAV | 100000 |
| Balance | 100000 |
| Daily realized loss | 0 |
| Nominal risk | 1% / USD 1000 |
| Remaining daily loss budget | USD 100 |
| Effective risk budget | USD 100 |
| Effective risk percentage | 0.1% of balance |

## 3. BUY/SELL examples

These prices are calculation illustrations from stored completed H1 BID candles and a live quote. They are not a production signal and not an order.

ATR 14 from the stored ledger: `0.001161767104901083`, source candle `2026-12-21T13:00:00.000Z`.

Quote used for the illustration: bid `1.07054`, ask `1.07068`.

| Direction | Entry | Stop | Target |
| --- | ---: | ---: | ---: |
| BUY | 1.07068 ask | 1.06893 | 1.07417 |
| SELL | 1.07054 bid | 1.07229 | 1.06705 |

Unit-test sizing with a 20-pip stop, NAV 100,000, and zero daily loss produced risk amount USD 100, 50,000 units, estimated margin 1070.14, and projected utilization 2.14028%. That pass still left `orderAuthorized=false`.

A live ATR stop near 17.5 pips with a USD 100 budget can produce non-integer units. The existing engine rejects that as `unit_precision`. Units are not rounded to force a pass.

## 4. Dashboard and readiness integration

`GET /api/oanda-readiness` now loads stored H1 BID candles and fills stop, target, and risk percent from the production calculation when those values exist. The report exposes:

- ATR value and source candle timestamp
- calculated stop-loss
- calculated take-profit
- nominal risk target
- effective risk budget in USD
- effective risk percentage
- daily remaining loss budget
- position units
- margin assessment
- explicit calculation rejection reasons

Live dashboard after restart:

- Approved calculation `REJECTED`
- ATR `0.001161767104901083` from `2026-12-21T13:00:00.000Z`
- Stop unavailable, target unavailable
- Nominal risk `1% / 1000 USD`
- Effective risk `100 USD (0.1%)`
- Remaining daily loss budget `100 USD`
- Position units unavailable, margin `not_run`
- Calculation rejection: `missing_direction`

Stop and target stay unset because the classifier is `NO_CONFIRMED_SIGNAL`. No direction was invented from market intelligence. Shadow-only values are not displayed as approved production calculations.

## 5. Remaining blockers

1. No confirmed production signal (`no_entries`).
2. Production stop-loss and take-profit remain unset until a confirmed BUY or SELL exists.
3. Position units and margin stay unrun until a confirmed direction exists.
4. A future sized trade can still fail closed on `unit_precision` if the USD 100 budget does not land on an integer unit.
5. Emergency halt remains `fail_closed`. Snapshot risk remains `SNAPSHOT_INVALID`.
6. Provider remains `jforex`. Cutover remains `not_approved`.
7. `signalEligible` remains false. `signalAuthorized` remains false.
8. Order authorization remains false.
9. Practice order network remains disabled.
10. Execution remains disabled.
11. The H1 ledger still ends at `13:00Z`. Later completed H1 candles were not collected in this phase.

The first Practice order still requires a valid signal and separate explicit authorization.

## 6. Focused tests and TypeScript

```
npx vitest run tests/oanda-practice-stop-target.test.ts tests/oanda-shadow-stop-target.test.ts tests/oanda-practice-readiness-report.test.ts tests/oanda-practice-readiness-dashboard.test.ts tests/oanda-practice-risk.test.ts tests/oanda-practice-snapshot-risk.test.ts tests/risk.test.ts tests/oanda-practice-execution.test.ts tests/oanda-practice-readiness-snapshot.test.ts tests/dashboard-localhost-only.test.ts
```

Result: 10 files, 121 tests, passed.

Covered cases include BUY and SELL calculation, ATR from completed H1 BID candles, incomplete candle rejection, insufficient history, invalid ATR, price rounding, protective stop direction, 2R target, 1% nominal target, 2% ceiling, USD 100 daily cap, remaining daily budget after a partial loss, position size and margin limits, stale quote rejection, missing account data, and fail-closed halt behavior. The USD 100,000 / zero-loss case asserts effective risk USD 100.

```
npx tsc --noEmit
```

Exit code 0.

## 7. Protected files, ledgers, and safety gates

| File | SHA-256 |
| --- | --- |
| EUR/USD Practice ledger | `bac21ef27ace71065686f6675070f577f29675d22d9b7a628cdf2bcb635e66a2` |
| JForex EUR/USD ledger | `f0b22be44a51799623590eccdb341d299b71566c3ef4ef502ee9fdd9fdf690b2` |
| `src/backtest/strategies.ts` | `54e224089e00a60e93d0ff0bfa1ed13c78af023be063dbf55051761d40f17123` |
| `src/jforex/liveCandles.ts` | `a3b9a782b792ac8a00fd6d6e241714e47b44a440c04fb57975cdc83d74cb32f7` |
| `src/analysis/indicators.ts` | `06d54f7141884ca44ea158827f6cc058f8cbe0bce5be27f45c3531cae6cac4a8` |
| `src/risk/limits.ts` | `bc044d4454bac3c7baa7f1f2657b3ba747b2b3e976fb299f1cb462eb9eee9a62` |
| `src/risk/calculate.ts` | `03def1e19cb0562c6bae9117066f4433ce0d8d84948417d7a3ed426222053d2e` |
| `src/oanda/practiceExecution.ts` | `665d64e5ab481f8939f5c0df4ccc7c26d7b21aa88ef157a7f9ffb54a52509f67` |

Ledger hashes were unchanged after the live readiness reads. No candle was appended.

| Gate | State |
| --- | --- |
| Emergency halt | `fail_closed` |
| Active provider | `jforex` |
| Cutover | `not_approved` |
| Order authorization | false |
| Practice order network | false |
| `submitPracticeOrder()` | `EXECUTION_DISABLED` |
| Order transport calls | 0 |

Phase 30C stops here. Phase 31 was not started.
