# PHASE 30B — Stop-Loss, Take-Profit and Risk Calculator

Run window: 2026-12-21 15:05 UTC.  
Scope: audit the existing risk path, keep production stop/target/risk-percent unset, and add a shadow-only ATR proposal.  
No order was submitted. Execution stayed disabled. The emergency halt was not cleared. Strategies, classifier, risk limits, provider, and cutover were not changed. No candle was collected. Credential values and account identifiers are omitted.

## Verdict

**SHADOW_ATR_PROPOSAL / PRODUCTION_STILL_BLOCKED**

No approved live stop-loss, take-profit, or trade risk-percent policy exists. A shadow-only ATR proposal was implemented and tested. Production readiness still supplies `null` stop, target, and risk percent. The current production signal remains `NO_CONFIRMED_SIGNAL`.

## 1. Existing implementation audit

| Area | Actual implementation | Live Practice status |
| --- | --- | --- |
| Risk engine | `src/oanda/practiceRisk.ts` `assessPracticeTradeRisk` sizes a **supplied** stop, target, and risk percent. BUY entry is ask. SELL entry is bid. | Usable only after those values exist |
| Position sizing | `src/risk/calculate.ts` `calculateRisk`. Risk amount = balance × risk percent / 100. Lots = risk amount / (stop pips × pip value). | Rejects missing/invalid risk percent and stop pips |
| Maximum risk | `DEFAULT_MAX_RISK_PERCENT = 2`. This is a cap, not a default trade risk. | Unchanged |
| Maximum size | `DEFAULT_MAX_LOTS = 2`. One standard lot is 100,000 units, so the implemented cap is 200,000 units. | Unchanged. Not rewritten to 100,000 units |
| Daily loss | `DEFAULT_MAX_DAILY_LOSS = 100` | Unchanged |
| Margin | `DEMO_RISK_POLICY`: safety factor 2.0, projected utilization cap 25% NAV | Unchanged |
| Price precision | Instrument `displayPrecision` 5. Bid, ask, stop, and target must sit on that grid. Units must match `tradeUnitsPrecision`. | Fail closed |
| Production SL/TP | Dashboard `GET /api/oanda-readiness` still passes `stopLossPrice: null`, `takeProfitPrice: null`, `riskPercent: null`. `assessPracticeSnapshotRisk` rejects missing stop or target. `buildPracticeMarketOrder` requires supplied on-grid prices. | Still missing |
| Backtest stops | `src/backtest/run.ts` defaults to 30 pip stop and 2× target when the caller omits them. These are historical simulation defaults. | Not a live policy |
| ATR | `src/analysis/indicators.ts` `atr()` period 14, Wilder smoothing. Used by intelligence and advisory code. ATR is a range, not a direction. | Available |
| Advisory ATR stops | `src/oanda/earlySignal.ts` uses 1.5 ATR stop and 2R target. Marked `advisory: true`, `approvedTrade: false`. | Not approved for Practice orders |
| Readiness integration | Missing stop, target, or risk percent remain blockers. Production paths do not import the new shadow module. | Fail closed |

Approved live policy found: none for stop distance, target distance, or the trade risk percent. The approved DEMO figures are the risk **limits** and the margin policy only.

## 2. Calculation policy and approval status

Status: **shadow-only, not approved**.

Proposed parameters, reused from existing Tradexa research rather than newly invented live settings:

| Parameter | Proposed shadow value | Rationale |
| --- | --- | --- |
| ATR period | 14 | Existing indicator default |
| ATR timeframe | Completed H1 BID candles | Production evaluation uses completed H1 as the latest bar |
| Stop multiple | 1.5 × ATR | Existing Phase 14 and early-signal research distance |
| Target multiple | 2R | Existing Phase 14 and early-signal research reward |
| BUY entry | Executable ask | Existing Practice risk rule |
| SELL entry | Executable bid | Existing Practice risk rule |
| Rounding | Stop away from entry, target away from entry, 5-decimal grid | Keeps protective and reward sides after precision |
| Risk percent | Must be supplied; no default | 2% remains the cap only |

This proposal is not wired into dashboard readiness, order construction, or execution. Explicit approval would be required before any production use.

## 3. Proposed or implemented changes

Added:

- `src/oanda/shadowStopTarget.ts`
  - `proposeShadowStopTarget()` — ATR stop/target proposal
  - `assessShadowPracticeRisk()` — proposal, then the existing Practice risk engine
- `tests/oanda-shadow-stop-target.test.ts`

Unchanged:

- Production strategies and classifier
- Dashboard null stop/target/risk percent
- Risk limits and margin policy
- Halt, provider, cutover, authorization, order network, execution

Fail-closed shadow rejects include missing direction, invalid or stale quote, off-grid prices, missing/short/invalid/incomplete candles, invalid ATR, zero stop distance after rounding, missing risk percent, risk above 2%, size above 2 lots, daily loss 100, margin above 25% NAV, unit precision, and halt not separately cleared.

## 4. BUY/SELL test results

Focused shadow tests: 8 passed.

| Case | Result |
| --- | --- |
| BUY entry | ask `1.07014`; stop below entry; target above entry |
| SELL entry | bid `1.07000`; stop above entry; target below entry |
| Quiet vs elevated range | larger ATR produced a wider stop |
| Precision | proposed prices remained on the 5-decimal grid |
| Missing candles / short history / zero ATR / incomplete bar | rejected |
| Stale quote / off-grid quote / missing risk percent | rejected |
| Passing shadow size | `SHADOW_RISK_PASSED`, `orderAuthorized=false`, `executableOrder=false` |
| Risk 2.01%, size above 2 lots, daily loss 100, margin above 25% | rejected |
| Halt `fail_closed` | rejected |

Existing `tests/oanda-practice-risk.test.ts`, `tests/oanda-practice-snapshot-risk.test.ts`, `tests/risk.test.ts`, `tests/oanda-practice-readiness-dashboard.test.ts`, and `tests/oanda-practice-execution.test.ts` also passed.

## 5. Risk and margin validation

Existing market data, no new candles:

| Field | Value |
| --- | --- |
| Ledger SHA-256 | `bac21ef27ace71065686f6675070f577f29675d22d9b7a628cdf2bcb635e66a2` |
| Ledger unchanged during this phase | true |
| H1 bars | 549 |
| Latest completed H1 | `2026-12-21T13:00:00.000Z` |
| Aligned H4 | `2026-12-21T08:00:00.000Z` |
| Latest H1 ATR 14 | 0.001161767104901083 |
| Quote | bid 1.07092, ask 1.07106, valid, tradeable |
| Account | USD, balance 100000, NAV 100000, margin used 0 |

Shadow proposals from that snapshot, not a trade signal:

| Direction | Entry | Stop | Target |
| --- | ---: | ---: | ---: |
| BUY | 1.07106 ask | 1.06931 | 1.07455 |
| SELL | 1.07092 bid | 1.07267 | 1.06743 |

These prices are shadow illustrations. The production classifier is still `NO_CONFIRMED_SIGNAL` / `no_entries`, so there is no authorized direction.

Shadow sizing with missing risk percent: `SHADOW_REJECTED` / `missing_risk_percent`.

Existing engine checks, unchanged:

- BUY uses ask, SELL uses bid
- Stop and target must be on the protective and reward sides
- Risk percent above 2 is rejected
- Size above 2 lots is rejected
- Daily loss at or above 100 is rejected
- Projected margin = margin used + 2.0 × estimated margin; utilization above 25% NAV is rejected
- Non-integer units at precision 0 are rejected as `unit_precision`

## 6. Remaining readiness blockers

1. No confirmed production signal.
2. Production stop-loss still missing. Shadow proposal is not approved.
3. Production take-profit still missing. Shadow proposal is not approved.
4. Production risk percent still missing. No approved default exists.
5. Emergency halt remains `fail_closed`.
6. Provider remains `jforex`. Cutover remains `not_approved`.
7. `signalEligible` remains false.
8. Order authorization remains false.
9. Practice order network remains disabled.
10. Execution remains disabled.

The H1 ledger still ends at `13:00Z`. The later completed `14:00Z` H1 was not collected in this phase.

## 7. Focused tests and TypeScript results

```
npx vitest run tests/oanda-shadow-stop-target.test.ts tests/oanda-practice-risk.test.ts tests/oanda-practice-snapshot-risk.test.ts tests/risk.test.ts tests/oanda-practice-readiness-dashboard.test.ts tests/oanda-practice-execution.test.ts
```

Result: 6 files, 69 tests, passed.

```
npx tsc --noEmit
```

Exit code 0.

Protected hashes unchanged:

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

## 8. Safety gates and order transport

| Gate | State |
| --- | --- |
| Emergency halt | `fail_closed` |
| Active provider | `jforex` |
| Cutover | `not_approved` |
| Order authorization | false |
| Practice order network | false |
| `submitPracticeOrder()` | `EXECUTION_DISABLED` |
| Order transport calls | 0 |

Phase 30B stops here. The ATR stop/target proposal remains shadow-only. Phase 31 was not started.
