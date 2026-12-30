# PHASE 29 — OANDA Practice Trade Readiness

Inspection time: 2026-12-21 14:52–14:56 UTC.  
Mode: Practice read-only inspection plus one independently safe technical fix.  
No order was submitted. Execution stayed disabled. The emergency halt was not cleared. Provider and cutover were not changed. Production strategy, classifier, confirmation policy, and risk limits were not changed. No candle was appended. Credential values and account identifiers are omitted.

Phase 26 and Phase 27 snapshots were not reused. Runtime values below come from live Practice GET reads, the current EUR/USD ledger, and the running dashboard.

## 1. Current runtime status

Overall readiness is `BLOCKED`. `tradeReady` is `false`. Diagnostic status is `NO_CONFIRMED_SIGNAL`.

| Check | Current result | Status |
| --- | --- | --- |
| Practice environment | `OANDA_ENVIRONMENT=practice`, market data enabled, environment gate `PASS` | PASS |
| Account summary | USD, balance 100000, NAV 100000, margin used 0, margin available 100000, open trades 0, observation fresh | PASS |
| EUR/USD instrument | `EUR_USD` valid, precision 5, pip location -4, minimum size 1, units precision 0, maximum order units 100000000, margin rate 0.02, tradeable true | PASS |
| Bid/ask quote | Latest dashboard refresh: bid 1.07157, ask 1.07172, spread 0.00015 (1.5 pips), tradeable true | PASS |
| Quote freshness | Quote time `2026-12-21T14:56:21.208Z`, age 895 ms, limit 15000 ms, quality `fresh` | PASS after the quote-clock fix |
| Latest stored H1 | Open `2026-12-21T11:00:00.000Z`, close `2026-12-21T12:00:00.000Z`. Count 547. Closed-series check passed. | Ledger intact, behind broker |
| Latest stored H4 | Open `2026-12-21T08:00:00.000Z`, close `2026-12-21T12:00:00.000Z`. Count 512. Closed-series check passed. Aligned H4 is the same bar. | PASS for stored integrity |
| Broker latest completed H1 | Read-only candle GET: `2026-12-21T13:00:00.000Z`. Completed bars after the stored H1: `12:00Z` and `13:00Z`. | Synchronization gap |
| Broker latest completed H4 | Read-only candle GET: `2026-12-21T08:00:00.000Z`. No later completed H4. The `12:00Z` H4 remains forming until `16:00Z`. | In sync |
| Candle freshness class | H1 and H4 both `fresh` under the existing 3-day live window | PASS under current policy |
| Dataset gate | `datasetReady=true`, `signalEligible=false`, reason `oanda_signal_not_authorized` | Dataset ready, signal not authorized |
| Daily realized loss | UTC date 2026-12-21, range complete, unique transactions 0, net realized 0, loss 0, validation passed | PASS |
| Conversion | USD account, `quoteToAccountRate=1` | PASS |
| Stop-loss / take-profit | Dashboard supplies `null`. No live Practice stop/target calculator exists. | BLOCKED |
| Risk percent / sizing | Dashboard supplies `null`. Calculator and limits exist and fail closed when values are missing. | BLOCKED |
| Daily loss cap | Live loss 0, cap 100 | PASS for the current day |
| Projected margin | Live account has margin used 0 and NAV 100000. No live size was computed because stop, target, and risk percent are missing. | Not run |
| Emergency halt | `fail_closed` from `data/tradexa-demo.db` | BLOCKED |
| Provider / cutover | Active provider `jforex`, OANDA `configured_not_active`, cutover `not_approved` | BLOCKED |
| Manual authorization | `orderAuthorized=false`, `signalAuthorized=false`, `manualAuthorizationRequired=true` | BLOCKED |
| Practice order network | `PRACTICE_ORDER_NETWORK_ENABLED=false` | BLOCKED |
| Execution | `submitPracticeOrder()` returned `EXECUTION_DISABLED`, `transportCalls=0` | BLOCKED |
| Dashboard | `GET /api/oanda-readiness` HTTP 200. `POST` HTTP 405, `No order was sent.` Market-data component `PASS`. | Read-only |

Ledger hashes after the reads matched the Phase 29 start hashes. EUR/USD remained 477351 bytes, SHA-256 `0c76258f56816011ee758f0842c197eb6bb2143b707e33aec0848519fd30f388`. The other Practice pair ledgers and the JForex EUR/USD ledger were also unchanged.

The first live dashboard GET at `2026-12-21T14:52:29.952Z` showed the quote-clock defect: bid 1.07124, ask 1.07138, reported age 391 ms and `quoteFresh=true`, while the quote reader returned `stale_quote` and the page freshness label was `stale`. That defect is described in section 4.

## 2. Current signal status

The production signal was evaluated on the stored ledger only.

| Field | Value |
| --- | --- |
| H1 bar | `2026-12-21T11:00:00.000Z` |
| H4 bar | `2026-12-21T08:00:00.000Z` |
| EMA_CROSSOVER H1/H4 | NO_SIGNAL / hold |
| EMA_TREND H1/H4 | NO_SIGNAL / flat |
| RSI H1/H4 | NO_SIGNAL / hold |
| MACD H1/H4 | NO_SIGNAL / hold |
| EMA_RSI H1/H4 | NO_SIGNAL / hold |
| Counts | 0 BUY, 0 SELL, 10 NO_SIGNAL |
| Classifier | `NO VALID SIGNAL` |
| Reason | `no_entries` |
| Final status | `NO_CONFIRMED_SIGNAL` |
| Evidence | `EVIDENCE_VALID` |
| Disagreement | false |
| Timeframe alignment | agreement |
| Intelligence | ranging, H1 flat, H4 flat, mixed. Intelligence cannot authorize an order. |

This is the current stored-bar signal. It is not a re-evaluation of the later completed H1 bars at `12:00Z` and `13:00Z`, because those bars were not collected.

No confirmed BUY or SELL exists. No direction or entry evidence is available for an order.

## 3. Blockers classified into A / B / C

### A. Signal-dependent

| Blocker | Source | Why it blocks | Resolvable without changing strategy? | Safest next action |
| --- | --- | --- | --- | --- |
| No confirmed signal (`no_entries`) | `src/jforex/liveCandles.ts` `classifyStrategyDecisions`; `src/oanda/readSignalReport.ts` `readOandaSignalReport`; `src/oanda/practiceReadinessReport.ts` `blockersFor` and `overallStatus` | All ten stored H1/H4 decisions are NO_SIGNAL. Confirmation requires at least two same-direction entries that are not all `EMA_TREND`. | Yes. Wait for a later production evaluation. Do not relax Policy A. | After the ledger contains the latest completed H1, re-evaluate. If the classifier still returns `NO VALID SIGNAL`, keep waiting. |
| Missing signal direction and entry evidence | `src/oanda/practiceSnapshotRisk.ts` `assessPracticeSnapshotRisk`; `src/oanda/orderReadiness.ts` `assessPracticeOrderReadiness` | Risk and order review run only after `CONFIRMED_BUY` or `CONFIRMED_SELL`. There is currently no direction to price. | Yes, by a later confirmed production signal. | Do not invent a direction from intelligence, ranging regime, or a single strategy. |

Strategy disagreement is not present on the current stored bars.

### B. Technically resolvable

| Blocker | Source | Why it blocks | Resolvable without changing strategy? | Safest next action |
| --- | --- | --- | --- | --- |
| Quote reader clock sampled before the pricing GET | `src/oanda/practiceReadinessLoad.ts` `loadPracticeReadinessDashboard`; `src/oanda/practicePricing.ts` `readPracticeEurUsdQuoteObservation` and `parsePracticeEurUsdPrice` | The observation clock was captured before the pricing response. A quote timestamped during the GET was treated as `stale_quote`, while the later report clock showed a fresh age. The dashboard then displayed stale freshness beside a fresh snapshot. | Yes. Sampling the clock after the response does not widen the 15-second window. | Fixed in this phase. See section 4. |
| EUR/USD H1 ledger behind the broker | `output/oanda-practice-candles/eurusd-bid.jsonl`; `src/oanda/forwardCollector.ts` `collectOandaForwardCandles`; `src/oanda/seriesCheck.ts` `validateOandaClosedSeries` | Stored H1 ends at `11:00Z`. Broker completed H1 bars exist at `12:00Z` and `13:00Z`. The stored-bar signal is therefore not the latest completed-bar signal. Closed-series validation still passes because it checks continuity and the 3-day age window, not broker lag. | Yes, by authorized collection of newly completed candles. Collection is a data update, not a strategy change. | Obtain explicit approval, then append only the newly completed H1 candles. Do not collect in this phase. H4 does not need collection yet. |
| Missing stop-loss and take-profit | `src/web/api.ts` `GET /api/oanda-readiness`; `src/oanda/practiceReadinessReport.ts` `blockersFor`; `src/oanda/practiceSnapshotRisk.ts` `assessPracticeSnapshotRisk`; `src/oanda/practiceOrder.ts` `buildPracticeMarketOrder` | Readiness always receives `stopLossPrice: null` and `takeProfitPrice: null`. Risk stays rejected. Order payload construction refuses a missing stop or target. Production strategies do not emit stops. Backtest 30/60 pip defaults are not a live Practice policy. | A supplied stop and target can be checked without changing strategy. Inventing prices would weaken fail-closed behavior. | After a confirmed signal, supply explicit on-grid stop and target prices for that proposal. Do not apply silent defaults. |
| Missing risk percent | Same dashboard and report path; `src/risk/calculate.ts` `calculateRisk`; `src/risk/limits.ts` | Readiness receives `riskPercent: null`. The 2% figure is a maximum, not an authorized default trade risk. Missing or non-finite risk percent stays blocked. | Yes, by supplying an explicit risk percent at or below 2. | Supply the risk percent with the proposed stop and target. Do not default it. |
| Risk assessment not run on the live snapshot | `src/oanda/practiceReadinessSnapshot.ts` `buildPracticeReadinessSnapshot`; `src/oanda/practiceSnapshotRisk.ts` `assessPracticeSnapshotRisk` | Live risk status is `SNAPSHOT_INVALID` because the halt is `fail_closed`. Missing stop, target, and risk percent would still reject the assessment after a halt clear. | The calculator is already implemented. Live sizing cannot run until required inputs exist. | Keep fail-closed. Re-run risk only after halt clear, confirmed signal, fresh quote, and supplied stop, target, and risk percent. |

Account, instrument, daily-loss, and conversion fields were present and valid. Those B items from earlier phases are not current blockers.

### C. Authorization / safety gates

| Blocker | Source | Why it blocks | Resolvable without changing strategy? | Safest next action |
| --- | --- | --- | --- | --- |
| Emergency halt | `src/jforex/execution/store.ts` `readEmergencyHalt`; `src/oanda/practiceAuthorization.ts` `interpretEmergencyHalt`; `src/oanda/practiceReadinessSnapshot.ts` halt section | Halt is `fail_closed`. Snapshot status becomes `INVALID_DATA`. Risk assessment does not proceed. | Yes, only by a separate authorized halt clear. This phase must not clear it. | Leave the halt closed until a later explicit halt-clear authorization. |
| Provider cutover | `src/oanda/marketData.ts` `resolveCollectionProvider`; `src/oanda/practiceReadinessReport.ts` closed flags | Active provider remains `jforex`. Cutover remains `not_approved`. Credential presence does not approve cutover. | Yes, only by separate cutover approval. | Leave provider and cutover unchanged. |
| OANDA signal not authorized | `src/oanda/eligibility.ts` `evaluateOandaReadiness`; `src/oanda/marketData.ts` `oandaGenuineSignalStatus` | `signalEligible` stays false. Caller-supplied authorization cannot mint eligibility. Report blocker `oanda_signal_not_authorized`. | Yes, only by a later authorized eligibility change. | Leave `signalEligible` and `signalAuthorized` false. |
| Order authorization and manual approval | `src/oanda/orderReadiness.ts` `manualAuthorizationRequired`; `src/oanda/practiceAuthorization.ts` `approvePracticeIntent` | `orderAuthorized` stays false. Approval requires `humanApproved === true` and a ready intent. | Yes, only by explicit manual approval of one reviewed intent. | Do not auto-authorize. |
| Practice order network | `src/oanda/practiceExecution.ts` `PRACTICE_ORDER_NETWORK_ENABLED` | Constant is `false`. Dashboard reports `practiceOrderNetworkEnabled=false`. | Yes, only by a later explicit enablement. | Leave the network disabled. |
| Execution disabled | `src/oanda/practiceExecution.ts` `submitPracticeOrder` | Runtime entry returns `EXECUTION_DISABLED` and never calls a transport. | Yes, only after every earlier gate is separately authorized. | Do not enable execution. Do not send an order. |

## 4. Technical fixes completed

One independently safe defect was fixed.

**Quote observation clock.** `readPracticeEurUsdQuoteObservation` now accepts an optional clock and, when that clock is supplied, samples it after the pricing response. `loadPracticeReadinessDashboard` passes its existing clock into that reader. The 15-second `QUOTE_MAX_AGE_MS` window is unchanged. A quote older than 15 seconds still returns `stale_quote`. Missing, invalid, and non-tradeable quotes still fail closed. Orders remain disabled.

Live verification after the fix:

- Direct readiness load at `2026-12-21T14:54:09.322Z`: quote reader `valid`, quote age 1864 ms, quality `fresh`.
- Restarted dashboard GET at `2026-12-21T14:55:57.593Z`: quote reader `valid`, age 1207 ms, quality `fresh`.
- Dashboard page refresh at `2026-12-21T14:56:20.428Z`: bid 1.07157, ask 1.07172, age 895 ms, freshness `fresh`. Overall still `BLOCKED`. Trade ready still `false`.

Regression coverage was added in `tests/oanda-practice-pricing.test.ts` and `tests/oanda-practice-readiness-dashboard.test.ts`.

No other production file was changed. Stop-loss, take-profit, and risk percent were left missing rather than filled with defaults. The H1 ledger lag was left in place because collection requires separate approval.

## 5. Remaining blockers

1. **A.** Stored production signal is `NO_CONFIRMED_SIGNAL` / `no_entries`.
2. **A.** No signal direction or entry evidence exists.
3. **B.** EUR/USD H1 ledger is behind the broker by the completed `12:00Z` and `13:00Z` bars. Collection was not performed.
4. **B.** Stop-loss is missing. No approved live stop calculator exists.
5. **B.** Take-profit is missing. No approved live target calculator exists.
6. **B.** Risk percent is missing. 2% is the maximum, not a default.
7. **C.** Emergency halt is `fail_closed`.
8. **C.** Active provider is `jforex`. Cutover is `not_approved`.
9. **C.** `signalEligible=false` and `oanda_signal_not_authorized`.
10. **C.** `orderAuthorized=false`. Manual approval is required.
11. **C.** Practice order network is disabled.
12. **C.** Execution is disabled. `submitPracticeOrder()` made 0 transport calls.

The dashboard remaining-blocker list matches items 1, 4–12. The H1 ledger lag is visible from the broker comparison and is not currently a dashboard blocker code, because candle freshness still uses the 3-day window.

## 6. Exact steps required before the first Practice order

These steps are sequential. None of them was taken in this phase.

1. Obtain explicit approval to collect newly completed EUR/USD Practice candles.
2. Append only completed H1 bars after `2026-12-21T11:00:00.000Z`. Collect a later H4 only after that H4 has completed.
3. Re-evaluate the production strategies and Policy A classifier on the updated ledger. Stop if the result is not `CONFIRMED_BUY` or `CONFIRMED_SELL` with `EVIDENCE_VALID`.
4. Re-read account summary, EUR/USD instrument metadata, bid/ask, and UTC-day realized loss immediately before review. Require a tradeable quote no older than 15 seconds.
5. Supply an explicit stop-loss, take-profit, and risk percent for that confirmed direction. Reject the proposal if any value is missing, off-grid, on the wrong side of the executable quote, above 2% risk, above 2 lots / 100000 units, at or above daily loss 100, or above 25% projected margin with the 2.0 safety factor.
6. Obtain a separate halt-clear authorization. Do not clear the halt from a readiness report.
7. Obtain separate provider-cutover approval if OANDA is to become the active provider.
8. Obtain separate signal-eligibility authorization. Keep `signalEligible` false until that authorization exists.
9. Review the sized intent manually. Require explicit human approval. Do not auto-authorize.
10. Enable Practice order network and execution only under a later explicit authorization.
11. Submit at most one Practice order after every previous step has passed. This phase did not reach that step.

## 7. Technical readiness versus trading authorization

The system is **not technically ready to proceed to an order once a valid signal exists**.

A confirmed signal would remove the current A blockers. It would not by itself make a Practice order technically ready:

- The H1 ledger must first include the latest completed bar.
- Stop-loss, take-profit, and risk percent must be supplied. The live path currently has no approved calculator for those values and does not invent them.
- Risk assessment must then pass the existing 2% / 2 lot / 100 daily-loss / 25% margin / 2.0 factor checks on a fresh executable quote.

Account, instrument, quote, daily-loss, and conversion readers are technically usable. After the quote-clock fix, a fresh quote is classified as fresh. The risk calculator sizes from the executable quote: BUY uses ask, SELL uses bid. Missing or invalid required values stay blocked.

Trading authorization is a separate closed state:

- Emergency halt remains `fail_closed`.
- Provider remains `jforex`.
- Cutover remains `not_approved`.
- `orderAuthorized` remains `false`.
- Practice order network remains disabled.
- Execution remains disabled.
- Zero order transport calls occurred.

Account, quote, and instrument reads passing does not authorize a trade.

### Risk and order-preparation verification

Checked against the existing implementation. No live stop, target, or risk percent was invented for an order.

| Rule | Implementation | Verification |
| --- | --- | --- |
| Entry uses the executable quote | `assessPracticeTradeRisk`: BUY uses ask, SELL uses bid | Source check. In-memory calculator check with supplied test prices: BUY and SELL both sized from the corresponding side. |
| Stop and target required | `assessPracticeSnapshotRisk` rejects `missing_stop_loss` / `missing_take_profit`. `buildPracticeMarketOrder` refuses missing or wrong-side prices. | In-memory assessment with halt treated as cleared only inside the check: `RISK_REJECTED`, reasons `missing_stop_loss` and `missing_take_profit`. Live dashboard still supplies nulls. |
| Risk percent required | Dashboard passes `null`. `calculateRisk` rejects non-positive risk percent. | Live over-limit check: 2.01% returns `risk_percent_limit`. Missing balance returns `invalid_balance`. |
| Maximum risk 2% | `DEFAULT_MAX_RISK_PERCENT = 2` | Unchanged hash `bc044d4454bac3c7baa7f1f2657b3ba747b2b3e976fb299f1cb462eb9eee9a62` |
| Maximum 2 lots / 100000 units | `DEFAULT_MAX_LOTS = 2`, `OANDA_UNITS_PER_STANDARD_LOT = 100000` | Existing risk tests reject `lot_size_limit`. Illustration only: live balance 100000 at 2% with a 30-pip stop would exceed 2 lots and is rejected. 30 pips is not a proposed live stop. |
| Daily loss cap 100 | `DEFAULT_MAX_DAILY_LOSS = 100`. Live validated loss 0. | Tests reject loss 100 and accept 99.99. Live daily loss status valid. |
| Projected margin ≤ 25% NAV, factor 2.0 | `DEMO_RISK_POLICY.marginSafetyFactor = 2.0`, `maxProjectedMarginUtilizationPercent = 25`. Projected = marginUsed + 2.0 × estimated. | Existing tests reject `margin_utilization`. In-memory 1-lot check on the live-like account stayed under 25%. Live order sizing was not run because stop, target, and risk percent are missing. |

An order remains blocked while any required value is missing or invalid.

## 8. Test and TypeScript verification

Focused tests:

```
npx vitest run tests/oanda-practice-pricing.test.ts tests/oanda-practice-readiness-dashboard.test.ts tests/oanda-practice-readiness-report.test.ts tests/oanda-practice-readiness-snapshot.test.ts tests/oanda-practice-risk.test.ts tests/oanda-practice-snapshot-risk.test.ts tests/oanda-practice-execution.test.ts tests/oanda-order-readiness.test.ts tests/oanda-practice-authorization.test.ts tests/oanda-signal-report.test.ts tests/risk.test.ts
```

Result: 11 files, 111 tests, passed.

```
npx vitest run tests/oanda-h1-h4-alignment.test.ts tests/oanda-decision-aggregate.test.ts tests/oanda-candidate-evidence.test.ts tests/oanda-practice-daily-loss.test.ts tests/oanda-practice-order.test.ts
```

First run: alignment test `evaluates the report and scanner on the H4 candle closed by the latest H1 close` timed out at 5000 ms. Immediate rerun of `tests/oanda-h1-h4-alignment.test.ts`: 8 tests, passed. The other four files passed on the first run.

```
npx tsc --noEmit
```

Exit code 0.

Unchanged protections:

| Item | Result |
| --- | --- |
| Production strategy | `src/backtest/strategies.ts` SHA-256 `54e224089e00a60e93d0ff0bfa1ed13c78af023be063dbf55051761d40f17123` |
| Classifier | `src/jforex/liveCandles.ts` SHA-256 `a3b9a782b792ac8a00fd6d6e241714e47b44a440c04fb57975cdc83d74cb32f7` |
| Indicators | `src/analysis/indicators.ts` SHA-256 `06d54f7141884ca44ea158827f6cc058f8cbe0bce5be27f45c3531cae6cac4a8` |
| Risk limits | `src/risk/limits.ts` SHA-256 `bc044d4454bac3c7baa7f1f2657b3ba747b2b3e976fb299f1cb462eb9eee9a62` |
| Risk calculator | `src/risk/calculate.ts` SHA-256 `03def1e19cb0562c6bae9117066f4433ce0d8d84948417d7a3ed426222053d2e` |
| Practice execution | `src/oanda/practiceExecution.ts` SHA-256 `665d64e5ab481f8939f5c0df4ccc7c26d7b21aa88ef157a7f9ffb54a52509f67` |
| EUR/USD Practice ledger | unchanged, 477351 bytes |
| Other Practice pair ledgers | unchanged versus Phase 27 |
| JForex EUR/USD ledger | unchanged, SHA-256 `f0b22be44a51799623590eccdb341d299b71566c3ef4ef502ee9fdd9fdf690b2` |
| Emergency halt | `fail_closed` |
| Provider | `jforex` |
| Cutover | `not_approved` |
| Order authorization | `false` |
| Practice order network | `false` |
| Order transport calls | 0 |

The dashboard on port 8787 was restarted only so the live readiness page would load the quote-clock fix. It remains read-only.

Phase 29 stops here. No order was placed. Execution was not enabled. Phase 30 was not started.
