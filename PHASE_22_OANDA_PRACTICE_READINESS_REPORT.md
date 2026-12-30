# PHASE 22 OANDA Practice Trade Readiness Audit

Audit time: 2026-12-20 22:37 UTC.  
Scope: read-only inspection of the existing OANDA Practice path.  
No order was submitted. Execution stayed disabled. The emergency halt was not cleared. Provider and cutover were not changed. No environment variable, risk limit, strategy, classifier, or candle ledger was changed. Credential values and account identifiers are omitted.

One-shot Practice GET reads were used for account summary, EUR_USD instrument metadata, pricing, the current UTC-day transaction list, and completed H1/H4 candles. Those reads did not write a ledger.

## 1. Executive summary

Tradexa is not eligible for a first OANDA Practice trade.

The Practice read path can retrieve a valid USD account summary, EUR_USD instrument metadata, a currently tradeable quote inside the 15-second window, and a complete UTC-day realized loss of 0. The stored EUR/USD H1/H4 ledger matches the latest completed Practice candles. Alignment is correct. Incomplete candles are not used.

The remaining blockers are:

1. Missing confirmed signal. The production classifier returns `NO VALID SIGNAL` / `ema_trend_only`.
2. Software fail-closed gates. `signalEligible` stays false, cutover stays `not_approved`, the active provider stays `jforex`, and `submitPracticeOrder()` returns `EXECUTION_DISABLED` with 0 transport calls.
3. Missing manual authorization. The emergency halt is `fail_closed`. No halt-clear reference and no one-time order approval exist. This audit did not create either.

Account, quote, and instrument reads passing does not make a trade eligible.

## 2. Readiness matrix

| Requirement | Current state | Status | Exact blocker | Required action |
| --- | --- | --- | --- | --- |
| Practice environment selected | `OANDA_ENVIRONMENT=practice`. Live host is rejected by config. | PASS | None | Keep Practice only. |
| Account summary retrievable | Practice GET `/summary` succeeded. Currency USD. NAV and balance valid. Open trades 0. | PASS | None | Re-read immediately before any later risk check. Account observation uses the 15-second window. |
| Daily loss available | UTC-day transaction read complete. Realized loss 0 USD. Cap 100. | PASS | None | Re-read on the trade day. Do not treat unrealized P/L as daily loss. |
| Instrument metadata | EUR_USD precision 5, pip location -4, min size 1, max units 100000000, margin rate 0.02. | PASS | None | Keep using broker metadata. |
| Instrument tradeable | Pricing payload `tradeable: true`. | PASS | None | Fail closed if a later quote is not tradeable. |
| Latest completed H1/H4 | Ledger and broker both end at H1 `2026-12-18T21:00Z` and stored H4 `2026-12-18T20:00Z`. Sunday session had not yet produced a new completed H1 at audit time. | PASS | None for completed-bar availability | After the next completed H1, collect only under a separate authorization. This audit did not append candles. |
| H1/H4 alignment | Evaluation uses H4 `2026-12-18T16:00Z`, close `20:00Z`, equal to the latest H1 close. Future pair: no. | PASS | None | Keep close-time alignment. |
| Incomplete candles excluded | Latest stored H1 and aligned H4 are complete. Closed-series checks passed. | PASS | None | Keep rejecting incomplete candles. |
| Quote freshness | Quote time `2026-12-20T22:37:17.332Z`. Official age 13303 ms. Limit 15000 ms. | PASS | None at this observation. Earlier Sunday checks failed `stale_quote`. | Re-read immediately before any later review. Do not relax 15 seconds. |
| Bid/ask and spread | Bid 1.06691, ask 1.06736, spread 0.00045. Bid/ask ordered and on the price grid. | PASS | None. No separate maximum-spread cap exists. | Keep bid/ask validity checks. |
| Stale quote fail-closed | `parsePracticeEurUsdPrice` rejects age over 15000 ms, future timestamps, and non-tradeable quotes. | PASS | None | Do not relax freshness. |
| Confirmed production signal | Verdict `NO VALID SIGNAL`. Reason `ema_trend_only`. Status `NO_CONFIRMED_SIGNAL`. | BLOCKED | Missing market signal: only `EMA_TREND` sell on H1 and aligned H4. | Wait for a later completed-bar evaluation. Do not change the classifier. |
| Signal eligibility | `signalEligible=false`. Dataset ready. Reason `oanda_signal_not_authorized`. | BLOCKED | Software/configuration gate. Caller authorization cannot mint eligibility. | A later authorized phase would have to change this gate. This audit does not. |
| Risk limits unchanged | 2% risk, 2 lots, daily loss 100, margin 25% NAV, factor 2.0. | PASS | None for the limit values. | Do not change limits. |
| Risk assessment runnable now | No confirmed candidate. Halt closed. Dashboard path has no stop, target, or risk percent. | BLOCKED | Missing signal, closed halt, and missing proposed-trade inputs. | Assess risk only after a confirmed signal and a separately cleared halt. |
| Emergency halt | Latest halt detail `fail_closed` since 2026-11-20 12:05:14 UTC. | BLOCKED | Missing manual authorization. | Clear only through the separately authorized halt-clear procedure after explicit approval. |
| Manual order approval | No Practice authorization record was created. `humanApproved` was not assumed. | BLOCKED | Missing manual authorization. | After a review-ready intent, require explicit human approval bound to that intent. |
| Provider and cutover | Active provider `jforex`. Cutover `not_approved`. OANDA `configured_not_active`. | BLOCKED | Software/configuration gate. | Do not approve cutover in this phase. |
| Execution flags | `ordersEnabled`, `orderAuthorized`, `executionAvailable`, `liveTradingEnabled` all false. | BLOCKED | Software/configuration gate. | Keep closed until a later explicit authorization. |
| Practice order network | `PRACTICE_ORDER_NETWORK_ENABLED=false`. `submitPracticeOrder()` returned `EXECUTION_DISABLED`, transport calls 0. | BLOCKED | Software/configuration gate. | Do not enable the network flag or POST an order. |
| Dashboard readiness wiring | `/api/oanda-readiness` builds the report from empty account, instrument, and quote inputs. | BLOCKED | Software/configuration gap. Direct GET readers work; the dashboard report does not call them. | A later implementation phase can wire the existing readers. This audit does not. |

## 3. Current signal status

Ledger evaluation used completed stored candles only. H4 was aligned to the latest H1 close.

| Field | Value |
| --- | --- |
| Signal timestamp | H1 open `2026-12-18T21:00:00Z`, close `2026-12-18T22:00:00Z` |
| Aligned H4 | open `2026-12-18T16:00:00Z`, close `2026-12-18T20:00:00Z` |
| Stored latest H4 | open `2026-12-18T20:00:00Z`, unused for this H1 close |
| Classifier verdict | `NO VALID SIGNAL` |
| Classifier reason | `ema_trend_only` |
| Final status | `NO_CONFIRMED_SIGNAL` |
| Evidence | `EVIDENCE_VALID` |
| Timeframe alignment | agreement |
| Buy / sell / no-signal counts | 0 / 2 / 8 |
| Unique sell strategy | `EMA_TREND` |
| `signalEligible` | false |
| Dataset ready | true |
| Eligibility reason | `oanda_signal_not_authorized` |

Latest decisions:

| Strategy | H1 `2026-12-18T21:00Z` | Aligned H4 `2026-12-18T16:00Z` |
| --- | --- | --- |
| EMA_CROSSOVER | hold | hold |
| EMA_TREND | sell | sell |
| RSI | hold | hold |
| MACD | hold | hold |
| EMA_RSI | hold | hold |

`EMA_TREND` is a continuous trend state, not an independent event confirmation. Two `EMA_TREND` sells still return `NO VALID SIGNAL`. There is no strategy disagreement. Intelligence reports a downtrend on both timeframes and cannot authorize an order.

The intelligence freshness window is 3 days, so the Friday bars still classify as `fresh` on Sunday. That label does not create a confirmed signal.

Exact reason no confirmed signal exists: the only entries are `EMA_TREND` sells, and the production classifier rejects trend-only confirmation.

## 4. Account and market data status

### Configuration

| Item | Observed |
| --- | --- |
| Practice environment | selected |
| Market-data reads | enabled in the current process |
| Credentials | present locally; values not printed |
| Requested collection provider | unset |
| Active provider | `jforex` |
| Cutover | `not_approved` |
| OANDA role | `configured_not_active` |

### Account

| Item | Observed |
| --- | --- |
| Summary GET | succeeded on the first attempt |
| Currency | USD |
| NAV | 100000, valid |
| Balance | 100000, valid |
| Margin used | 0 |
| Margin available | 100000 |
| Open trade count | 0 |
| Daily realized loss | 0 USD for 2026-12-20 |
| Transaction range | complete, 0 transactions |

Account, NAV, currency, open-trade count, and daily loss are available. Conversion is not required for a USD account.

### Instrument

| Item | Observed |
| --- | --- |
| Name | EUR_USD |
| Display precision | 5 |
| Pip location | -4, matches the EURUSD pip size |
| Minimum trade size | 1 |
| Trade units precision | 0 |
| Maximum order units | 100000000 |
| Margin rate | 0.02 |
| Tradeable | true |

Precision and min/max constraints validated.

### Quote

| Item | Observed |
| --- | --- |
| Official reader | accepted |
| Quote timestamp | `2026-12-20T22:37:17.332Z` |
| Request start | `2026-12-20T22:37:30.635Z` |
| Calculated age | 13303 ms |
| Maximum age | 15000 ms |
| Bid / ask | 1.06691 / 1.06736 |
| Spread | 0.00045 |
| Tradeable | true |

A second pricing GET in the same audit also parsed as fresh: age 13592 ms at request start and 13892 ms at response receipt. Earlier Sunday diagnostics recorded `stale_quote` and `not_tradeable`. Freshness remains fail-closed and must be rechecked at review time.

### Candles

| Series | Stored count | Latest completed open | Close | Incomplete | Closed-series check |
| --- | ---: | --- | --- | --- | --- |
| H1 | 533 | 2026-12-18T21:00Z | 2026-12-18T22:00Z | no | ok |
| Stored H4 | 509 | 2026-12-18T20:00Z | 2026-12-19T00:00Z | no | ok |
| Aligned H4 used for the signal | 508 | 2026-12-18T16:00Z | 2026-12-18T20:00Z | no | ok |

A Practice candle GET from Friday close through the audit time returned the same latest completed H1 and H4 opens. A GET limited to the Sunday evening window returned empty because no new H1 or H4 had completed yet. The Sunday session had opened, and the first new H1 was still in progress.

EUR/USD ledger fingerprint after the audit: 469736 bytes, last write 2026-12-20 22:15:02 UTC, SHA-256 `e122403758d792c7ebbffe1def7ffb668ce60c15f3589efb9fce74389931e554`. The other practice ledgers were also unchanged.

## 5. Risk gate status

Implemented limits, unchanged:

| Control | Implemented value |
| --- | --- |
| Maximum risk | 2% |
| Maximum position size | 2 standard lots |
| Units per standard lot | 100000 |
| Implied maximum units | 200000 |
| Daily loss cap | 100 in account currency |
| Projected margin limit | 25% NAV |
| Margin safety factor | 2.0 |
| Quote and account observation window | 15000 ms |
| Existing open trades | must be 0 |
| Emergency halt | must be separately cleared |

The 100000-unit figure is one standard lot. The implemented position cap is 2 lots.

Live inputs that are currently available: account summary, instrument metadata, quote, daily loss 0, open trades 0, USD conversion rate 1.

Risk assessment did not run. `assessPracticeSnapshotRisk` stops before sizing when the snapshot is not ready or no confirmed candidate exists. Current missing or blocking risk inputs:

- no confirmed BUY or SELL
- emergency halt `fail_closed`
- no proposed stop loss
- no proposed take profit
- no proposed risk percent
- dashboard readiness path supplies none of the live account or quote fields

A filled snapshot built from this audit's live reads was valid for account, instrument, quote, daily loss, and conversion. The only snapshot reason was `emergency_halt`, so the snapshot status was `INVALID_DATA`.

## 6. Emergency halt status

| Item | Observed |
| --- | --- |
| `readEmergencyHalt(data/tradexa-demo.db)` | `fail_closed` |
| Latest `emergency_halt` detail | `fail_closed` |
| Latest halt event time | 2026-11-20 12:05:14 UTC |
| Halt cleared in this phase | no |

`recordReadOnlyNote("emergency_halt", detail)` accepts only `fail_closed`. Any other detail throws `halt_clear_not_authorized`.

Authorized clear process, not executed:

1. A human explicitly approves clearing the halt. This audit does not assume that approval.
2. A separate halt-clear reference is created for that approval. The reference must match `halt_clear_` plus 8 to 64 letters, digits, or underscores.
3. `DemoExecutionStore.recordSeparatelyAuthorizedHaltClear(reference, nowMs)` writes audit detail `separately_authorized_clear`.
4. `readEmergencyHalt()` then returns `separately_cleared` only while that latest detail remains `separately_authorized_clear`.
5. Clearing the halt does not approve an order, enable execution, or change cutover.

This phase did not generate a halt-clear reference.

Practice order authorization, also not executed:

1. A confirmed candidate must reach `READY_FOR_MANUAL_REVIEW` with `EVIDENCE_VALID`.
2. Risk must already be `checks_passed`.
3. `approvePracticeIntent` requires `humanApproved === true`, Practice environment, EUR_USD, matching units/stop/target, and a TTL of at most 15 minutes.
4. `consumePracticeAuthorization` still requires a separately cleared halt and consumes the approval once.
5. JForex authorization records are rejected on the Practice path.

## 7. Execution safety status

Path from signal to `submitPracticeOrder()`:

1. Production evaluation uses `classifyStrategyDecisions`. Current result: no confirmed signal.
2. `evaluateOandaReadiness` keeps `signalEligible=false` with `oanda_signal_not_authorized`.
3. `assessPracticeOrderReadiness` returns a candidate rejection for `ema_trend_only`.
4. Risk assessment does not start without a confirmed candidate and a ready snapshot.
5. `approvePracticeIntent` cannot authorize a missing or unready intent.
6. `attemptPracticeOrder` rejects a halt that is not separately cleared, then still needs a consumed one-time authorization.
7. Runtime `submitPracticeOrder()` ignores caller input and returns immediately.

| Gate | Current state |
| --- | --- |
| Active provider | `jforex` |
| Cutover | `not_approved` |
| `ordersEnabled` | false |
| `orderAuthorized` | false |
| `executionAvailable` | false |
| `liveTradingEnabled` | false |
| `PRACTICE_ORDER_NETWORK_ENABLED` | false |
| Runtime submit status | `EXECUTION_DISABLED` |
| Runtime submit reason | `execution_disabled` |
| Runtime transport calls | 0 |
| Order POST calls in this audit | 0 |
| Practice GET calls in this audit | summary, instruments, pricing, transactions, candles only |

The order allowlist helper accepts POST `/v3/accounts/{id}/orders` on the Practice host shape. The runtime entry never builds that request while network execution is disabled. Candle, summary, instrument, pricing, and transaction readers are GET-only. Live trading remains false.

## 8. Exact remaining blockers

Software or configuration blockers:

- `signalEligible` is hard-closed with `oanda_signal_not_authorized`.
- Active provider is `jforex` and cutover is `not_approved`.
- `ordersEnabled`, `orderAuthorized`, `executionAvailable`, and `liveTradingEnabled` are false.
- `PRACTICE_ORDER_NETWORK_ENABLED` is false.
- `submitPracticeOrder()` is execution-disabled and makes 0 transport calls.
- `/api/oanda-readiness` does not load live account, instrument, quote, or daily-loss reads.

Missing market signal:

- Latest verdict is `NO VALID SIGNAL` / `ema_trend_only`.
- No confirmed BUY or SELL exists on the latest completed aligned bars.

Missing manual authorization:

- Emergency halt is `fail_closed`.
- No separately authorized halt-clear reference exists.
- No explicit Practice order approval exists.

Not current blockers, but must be rechecked at review time:

- Quote age was 13303 ms, inside 15000 ms, and earlier Sunday reads failed freshness.
- Account and quote observations expire after 15 seconds.
- A later completed H1 will change the evaluated signal timestamp.

## 9. Minimum next steps toward the first Practice trade

1. Leave execution, halt, cutover, classifier, risk limits, and ledgers unchanged.
2. After the next completed H1, re-evaluate the stored or newly authorized Practice candles. Do not treat `ema_trend_only` as a candidate.
3. If a later phase is explicitly authorized to collect, append only completed Practice candles. Do not invent Sunday bars.
4. Wire or separately run the existing Practice GET readers before any risk review. Recheck quote age, tradeable state, account summary, and daily loss inside the 15-second window.
5. Only after a confirmed signal, and only with explicit human approval, follow the halt-clear procedure. Do not invent a `halt_clear_` reference.
6. Only after halt clear, risk checks, and a bound one-time human approval could a later phase consider enabling Practice execution. That enablement is outside this audit.

Smallest safe next action: keep every gate closed and re-evaluate the EUR/USD signal after the next completed H1. Do not clear the halt, approve cutover, or submit an order.

## Verification

Focused tests:

- `tests/oanda-practice-readiness-report.test.ts`
- `tests/oanda-practice-readiness-snapshot.test.ts`
- `tests/oanda-order-readiness.test.ts`
- `tests/oanda-practice-execution.test.ts`
- `tests/oanda-practice-authorization.test.ts`
- `tests/oanda-practice-risk.test.ts`
- `tests/oanda-practice-pricing.test.ts`
- `tests/oanda-practice-read.test.ts`
- `tests/oanda-practice-daily-loss.test.ts`
- `tests/oanda-signal-report.test.ts`
- `tests/oanda-h1-h4-alignment.test.ts`
- `tests/jforex-strategy-signals.test.ts`

Result: 12 files, 85 tests, all passed. `npx tsc --noEmit` passed.

Safety checks after the audit:

- No order transport request was made.
- `submitPracticeOrder()` transport calls: 0.
- Candle ledger hashes and sizes unchanged.
- Classifier, risk limits, halt, provider, cutover, and execution flags unchanged.
- This report contains no API token and no account identifier.

This phase stops here. No fix was implemented. No trade was placed.
