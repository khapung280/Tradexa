# OANDA Practice first-trade readiness audit

Audit time: 2026-12-19 07:32–07:33 UTC (Saturday).  
Scope: read-only inspection of the existing Tradexa Forex system.  
QuantConnect was not used. No collector was started. No provider cutover was approved. No order was submitted or simulated. No ledger, database, strategy, risk limit, halt, or execution flag was changed.

This report does not treat fixture data as live evidence. Candle, signal, halt, account, quote, and daily-loss figures below come from the local ledgers, the demo database, process/task observation, and one-shot OANDA Practice GET reads.

## 1. Current runtime status

| Item | Observed value |
| --- | --- |
| Active collection provider | `jforex` |
| Requested provider | unset |
| Cutover | `not_approved` |
| OANDA runtime config | `oanda_disabled` because `OANDA_MARKET_DATA_ENABLED` is unset |
| OANDA credentials | present locally; values not printed |
| `OANDA_ENVIRONMENT` | `practice` |
| JForex collector process | stopped |
| JForex broker adapter (`DemoAdapterMain`) | stopped |
| Supervisor process | stopped |
| Supervisor scheduled task | registered, state `ready`, last result `0` |
| Last JForex collection run | `20261205T0249Z`, exit `session_not_connected` at 2026-12-05 07:49:52 UTC |
| Collection health | `DISCONNECTED` |
| Dashboard listener on port 8787 | not running |
| Mode | `DEMO_PLANNING_AND_TESTING_ONLY` |

### JForex active collection versus OANDA Practice read access

These are separate paths.

**JForex active collection** is the live DEMO candle path. `resolveCollectionProvider()` always returns `activeProvider: "jforex"` and `cutover: "not_approved"`. The JForex collector writes `output/demo-signal-candles/eurusd-bid.jsonl`. Strategy evaluation for that path uses completed JForex H1/H4 candles and requires 200 bars. That collector is currently stopped, and the JForex ledger has not been updated since 2026-12-05.

**OANDA Practice read access** is a side path. It can read Practice candles, account summary, instrument metadata, pricing, and UTC-day transactions from `https://api-fxpractice.oanda.com`. It does not become the active collector. Credential presence does not approve cutover. The installed runtime currently refuses those reads because `OANDA_MARKET_DATA_ENABLED` is unset, so `readOandaConfig()` returns `oanda_disabled`.

This audit did not change `.env`. After recording that runtime gate, it performed one-shot Practice GET reads with a process-local config copy so account, quote, and daily-loss availability could be measured. Those reads did not write the OANDA ledger and did not POST an order.

## 2. Latest valid signal evidence

No genuinely confirmed EUR/USD signal exists on either path.

### OANDA Practice ledger evaluation

The OANDA EUR/USD ledger `output/oanda-practice-candles/eurusd-bid.jsonl` is readable.

| Series | Accepted bars | Latest completed open | Expected last completed open before the weekend | Status |
| --- | --- | --- | --- | --- |
| H1 | 525 | 2026-12-18 13:00 UTC | 2026-12-18 21:00 UTC | behind Friday close |
| H4 | 506 | 2026-12-18 08:00 UTC | 2026-12-18 20:00 UTC | behind Friday close |

Both series are above the 200-bar minimum, internally contiguous, and provenance-valid. Dataset readiness is true. `signalEligible` remains false with reason `oanda_signal_not_authorized`.

The five strategies on the latest stored bars:

| Strategy | H1 2026-12-18 13:00 UTC | H4 2026-12-18 08:00 UTC |
| --- | --- | --- |
| EMA_CROSSOVER | hold / NO_SIGNAL | hold / NO_SIGNAL |
| EMA_TREND | flat / NO_SIGNAL | sell / SELL |
| RSI | hold / NO_SIGNAL | hold / NO_SIGNAL |
| MACD | hold / NO_SIGNAL | hold / NO_SIGNAL |
| EMA_RSI | hold / NO_SIGNAL | hold / NO_SIGNAL |

Classifier result: `NO VALID SIGNAL`, reason `ema_trend_only`.  
Final status: `NO_CONFIRMED_SIGNAL`.  
Evidence status: `EVIDENCE_VALID`.  
Buy count 0, sell count 1, no-signal count 9.

EMA_TREND on H4 is a continuous trend sell, not an independent confirmed entry. H1 has no trend signal. One strategy on one timeframe is not a confirmed EUR/USD signal. Market intelligence reports a mixed regime and cannot authorize an order.

The intelligence freshness window is 3 days, so those Friday bars still classify as `fresh` on Saturday. That label does not mean the ledger contains the Friday session close. H1 is missing 14:00–21:00 UTC on 2026-12-18. H4 is missing 12:00, 16:00, and 20:00 UTC on 2026-12-18. The ledger file was last written at 2026-12-18 14:05:55 UTC.

### JForex DEMO signal panel

| Item | Observed value |
| --- | --- |
| Panel state | `DATA_GAP` |
| Consensus | `INSUFFICIENT DATA` |
| H1 accepted / required | 48 / 200 |
| H4 accepted / required | 12 / 200 |
| Latest H1 open | 2026-12-05 06:00 UTC |
| Latest H4 open | 2026-12-05 00:00 UTC |
| Last accepted candle | 2026-12-05 07:00:01 UTC |
| Candidate | none |
| Warmup eligible | false |

The active JForex path cannot produce a current signal. The OANDA path has enough bars to evaluate, and that evaluation is `NO_CONFIRMED_SIGNAL`.

## 3. OANDA Practice account and quote readiness

Official runtime reads are closed (`oanda_disabled`). The one-shot Practice GET audit still reached the Practice host.

### Account summary

| Field | Value |
| --- | --- |
| Read result | success, 1 attempt |
| Currency | USD |
| Balance | 100000 |
| NAV | 100000 |
| Unrealized P/L | 0 |
| Margin used | 0 |
| Margin available | 100000 |
| Open EUR/USD trade count | 0 |
| Conversion | USD account, quote-to-account rate 1 |

Account summary is available and internally valid. No account ID is recorded here.

### Instrument

EUR_USD metadata read succeeded: display precision 5, pip location -4, minimum trade size 1, margin rate 0.02.

### Quote

Practice EUR_USD pricing GET returned `not_tradeable`. Bid/ask were not accepted. Quote age could not be classified as fresh. The 15-second quote gate (`QUOTE_MAX_AGE_MS = 15000`) therefore fails. This audit ran on Saturday, inside the OANDA weekend close. The dashboard live-quote path was also unavailable.

A later weekday read is required before quote readiness can pass. This audit did not wait for the Sunday open and did not invent a quote.

### Daily loss

UTC-day Practice transaction read succeeded and proved a complete range. Realized daily loss is `0 USD`, under the 100-unit daily-loss cap. Daily loss is not the blocker.

## 4. Risk and safety gate status

| Gate | Status |
| --- | --- |
| Emergency halt | `fail_closed` |
| Manual approval | required; none granted |
| `ordersEnabled` | false |
| `orderAuthorized` | false |
| `executionAvailable` | false |
| `manualDemoExecutionEnabled` | false |
| `liveTradingEnabled` / `liveTrading` | false |
| `signalEligible` | false |
| `signalAuthorized` | false |
| `PRACTICE_ORDER_NETWORK_ENABLED` | false |
| `submitPracticeOrder()` | `EXECUTION_DISABLED`, transport calls 0 |
| Order lifecycle | `MOCK_ONLY_NO_ORDER` |
| Execution status | `NOT_AUTHORIZED` |
| Max risk | 2% |
| Max lots | 2 |
| Max daily loss | 100 |
| Margin safety factor | 2.0 |
| Max projected margin utilization | 25% |
| Current margin used | 0 |
| Current open trades | 0 |

Account NAV, free margin, and zero daily loss would be usable inputs later. They do not authorize a trade. Risk sizing was not run because there is no confirmed candidate, no accepted quote, and no stop/target/risk-percent package. The halt remains fail-closed. A clear halt would still not approve an order.

## 5. Exact blockers preventing the first Practice trade

### Missing data

1. OANDA H1/H4 ledger stops before the Friday 2026-12-18 session close.
2. JForex collector is stopped; JForex H1/H4 history is below 200 bars and last updated on 2026-12-05.
3. OANDA quote is not tradeable, so no fresh Practice bid/ask is available.
4. Runtime OANDA reads are disabled by unset `OANDA_MARKET_DATA_ENABLED`.

### Missing signal

5. OANDA five-strategy result is `NO_CONFIRMED_SIGNAL` (`ema_trend_only`).
6. JForex consensus is `INSUFFICIENT DATA`.
7. `evaluateOandaReadiness()` keeps `signalEligible` false and `candidate` null.

### Configuration blockers

8. Active provider remains `jforex`.
9. Cutover remains `not_approved`.
10. `OANDA_MARKET_DATA_ENABLED` is unset, so the installed runtime will not perform Practice reads.
11. Dashboard `/api/oanda-readiness` currently builds from an empty account/quote snapshot; it is not a live Practice readiness feed.

### Safety blockers

12. Emergency halt is `fail_closed`.
13. Manual approval is required and has not been given.
14. All execution flags remain false.
15. `PRACTICE_ORDER_NETWORK_ENABLED` is false; `submitPracticeOrder()` cannot call the network.
16. Stop-loss, take-profit, and risk percent are not present for a Practice intent.

The first Practice trade is blocked even if a later signal appears, until the safety and execution gates are separately authorized. Conversely, opening those gates now would still be insufficient because there is no confirmed signal and no tradeable quote.

## 6. Minimum changes required, in priority order

These are later authorized steps. This audit did not perform them.

1. Keep execution closed. Do not enable order submission to “see if it works.”
2. Restore a complete OANDA Practice H1/H4 ledger through the latest completed session bars, without using fixture candles.
3. Re-evaluate the five strategies on those completed bars and require a real `CONFIRMED_BUY` or `CONFIRMED_SELL`. Do not treat EMA_TREND alone as confirmation.
4. Enable OANDA Practice reads in local config if runtime account/quote reads are required. This still must not change `activeProvider` or approve cutover.
5. Re-read a tradeable EUR_USD Practice quote during market hours and accept it only if it is at most 15 seconds old.
6. Re-read account summary, daily loss, margin, and open-trade count at that same time.
7. Separately clear the emergency halt through the existing halt-clear path. This audit did not clear it.
8. Prepare stop, target, and risk percent, then require explicit manual approval.
9. Only after the above, a later phase may consider enabling Practice order submission. Cutover remains a separate decision and is not required merely to keep JForex as the active collector.
10. Do not use QuantConnect, paid nodes, or live trading for this first Practice trade.

## 7. Whether the first Practice trade is technically achievable without QuantConnect

Yes. The existing Tradexa OANDA Practice modules can read the Practice account, evaluate the OANDA ledger, apply the five-strategy classifier, and later submit a Practice order after separate authorization. QuantConnect Cloud is not required.

That trade is not achievable in the current runtime. The shortest safe path is still inside Tradexa, but it is blocked by missing confirmation, incomplete latest candles, a non-tradeable quote, fail-closed halt, and closed execution flags.

## 8. Final verdict

**BLOCKED**

The first OANDA Practice trade is not ready. No confirmed EUR/USD signal exists. The OANDA ledger is behind the Friday close. The Practice quote is not tradeable. Runtime OANDA reads are disabled. The emergency halt is fail-closed. Execution remains disabled. JForex collection is stopped and is not a substitute signal source.

No order was sent. No flag was enabled. No collector was started.

## Safety

| Gate | Observation |
| --- | --- |
| `activeProvider` | `jforex` |
| `cutover` | `not_approved` |
| `ordersEnabled` | false |
| `orderAuthorized` | false |
| `executionAvailable` | false |
| `manualDemoExecutionEnabled` | false |
| `liveTradingEnabled` | false |
| `signalEligible` | false |
| `PRACTICE_ORDER_NETWORK_ENABLED` | false |
| Emergency halt | `fail_closed` |
| QuantConnect | not used |
| Broker order | not submitted |
