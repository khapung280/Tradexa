# OANDA Practice read-only recovery

Inspection time: 2026-12-19 07:36 UTC (Saturday).  
Scope: prepare the existing OANDA Practice read-only market-data path for reliable EUR/USD signal evaluation.  
This phase did not enable trading, clear any safety gate, start a collector, download candles, append the ledger, change execution flags, approve cutover, modify strategies, or change risk limits. Credential values are omitted.

Evidence sources: local environment scopes, `.env` key names only, OANDA ledger `output/oanda-practice-candles/eurusd-bid.jsonl`, demo database halt audit, strategy re-evaluation on the stored ledger, and the same-day first-trade audit Practice GET at 2026-12-19 07:33 UTC. This recovery phase issued no new OANDA request.

## 1. Exact market-data configuration blocker

The installed runtime refuses OANDA Practice reads because `OANDA_MARKET_DATA_ENABLED` is unset.

`readOandaConfig()` requires all of the following, in order:

1. `OANDA_ENVIRONMENT` trimmed equal to `practice`
2. `OANDA_MARKET_DATA_ENABLED` trimmed equal to `true`
3. non-empty `OANDA_API_TOKEN` and `OANDA_ACCOUNT_ID` that pass the local format checks

If the flag is anything other than `true`, including unset, the function returns `oanda_disabled` before credentials are used. Live and fxTrade hosts are rejected by the `practice` environment check.

Observed presence at 2026-12-19 07:36 UTC:

| Variable | Process | User | Machine | `.env` |
| --- | --- | --- | --- | --- |
| `OANDA_ENVIRONMENT` | `practice` | `practice` | unset | absent |
| `OANDA_API_TOKEN` | present | present | unset | absent |
| `OANDA_ACCOUNT_ID` | present | present | unset | absent |
| `OANDA_MARKET_DATA_ENABLED` | unset | unset | unset | absent |
| `MARKET_DATA_PROVIDER` | unset | unset | unset | absent |

Runtime result: `readOandaConfig(process.env)` = `oanda_disabled`.  
`resolveCollectionProvider()` = `activeProvider: "jforex"`, `cutover: "not_approved"`, `oanda: "disabled"`, reason `jforex_active_oanda_disabled`.

### Why the flag is unset

The flag was never installed in any loading source.

- `.env.example` comments the OANDA block and says to leave it unset to keep OANDA disabled.
- QC1 recorded that credentials live in User env and that `OANDA_MARKET_DATA_ENABLED` stayed unset so config fails closed.
- The local `.env` contains bot, AI, Tailscale, and dashboard keys only. It has no `OANDA_*` keys.
- User and Machine scopes also leave the flag unset.
- Dashboard `startDashboard()` and bot `loadEnv()` call `loadDotenv({ quiet: true })`. dotenv 18.0.9 loads `.env` into `process.env` and, by default, does not override a key that is already set. Because `.env` has no OANDA keys, dotenv cannot supply the missing flag.

### Environment loading and precedence

OANDA readers take `process.env` (or a caller-supplied env object). They do not read `.env` themselves.

Effective precedence for a Tradexa process:

1. Values already present in the process environment, inherited from User/Machine at process start.
2. `.env` values loaded later by dotenv, only for keys that are still unset in that process.
3. Unset keys stay unset. `readOandaConfig()` then fails closed.

Current User env already supplies `OANDA_ENVIRONMENT=practice` plus the token and account ID. A newly started process inherits those values. The missing piece is the market-data flag.

### Market-data permission is independent of order permission

Enabling `OANDA_MARKET_DATA_ENABLED=true` would allow Practice GET reads through `readOandaConfig()`. It would not:

- set `PRACTICE_ORDER_NETWORK_ENABLED` (constant `false`)
- change `submitPracticeOrder()`, which returns `EXECUTION_DISABLED` with 0 transport calls
- set `ordersEnabled`, `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, or `liveTradingEnabled`
- set `signalEligible` or `signalAuthorized`
- change `activeProvider` away from `jforex`
- approve cutover

`resolveCollectionProvider()` still returns `jforex` / `not_approved` after a successful OANDA config read. Credential presence does not approve cutover. Setting `MARKET_DATA_PROVIDER=oanda` reports `oanda_cutover_not_approved` and is not applied.

Candle transport allows GET `/v3/accounts/{id}/instruments/EUR_USD/candles` on `https://api-fxpractice.oanda.com` only. Account summary and instrument reads are GET-only. Pricing is GET-only. Order POST remains behind the separate execution gate.

## 2. Safe read-only configuration instructions

These are later authorized steps. This phase did not apply them.

Minimum local configuration for OANDA Practice read-only candles and quotes:

1. Keep `OANDA_ENVIRONMENT=practice`.
2. Keep the existing User-env token and account ID. Do not copy those values into chat, reports, source, or logs.
3. Set `OANDA_MARKET_DATA_ENABLED=true` in the same User environment that already holds the Practice credentials, or in `.env` if a later phase chooses file-based loading. The value must be exactly `true`.
4. Restart the process that will perform the reads so it inherits the new User value. dotenv will not override an already-set process value, and an already-running process will not see a later User-env change.
5. Leave `MARKET_DATA_PROVIDER` unset. Do not request OANDA cutover.
6. Leave `PRACTICE_ORDER_NETWORK_ENABLED` false. Do not change execution flags.
7. Do not set `signalAuthorized=true`. Dataset readiness can become true while `signalEligible` stays false with reason `oanda_signal_not_authorized`.

After that change, `readOandaConfig()` can succeed while orders remain disabled. A successful config read is market-data permission only.

Do not place the token in `.env.example`. Do not print Authorization headers. Dashboard `/api/oanda-readiness` currently builds from `emptyPracticeReadiness()`, so enabling the flag alone does not make that endpoint a live Practice feed.

## 3. Candle freshness and recovery plan

Ledger: `output/oanda-practice-candles/eurusd-bid.jsonl`  
Status: readable, 1031 records, last written 2026-12-18 14:05:55 UTC.  
This phase did not download or append candles. File size and mtime were unchanged after inspection.

| Series | Accepted bars | Latest completed open | Expected last completed open before the weekend | Missing completed opens |
| --- | --- | --- | --- | --- |
| H1 | 525 | 2026-12-18 13:00 UTC | 2026-12-18 21:00 UTC | 14:00, 15:00, 16:00, 17:00, 18:00, 19:00, 20:00, 21:00 UTC on 2026-12-18 |
| H4 | 506 | 2026-12-18 08:00 UTC | 2026-12-18 20:00 UTC | 12:00, 16:00, 20:00 UTC on 2026-12-18 |

Both series pass `validateOandaClosedSeries()`: 525 and 506 bars, above the 200-bar minimum, internally contiguous, provenance-valid. Dataset readiness is true. The ledger is still behind the Friday session close.

OANDA forex candles stop Friday 17:00 America/New_York and resume Sunday 17:00 America/New_York. December 2026 is EST (UTC-5), so Friday close is Friday 22:00 UTC and Sunday reopen is Sunday 22:00 UTC. At inspection time the market was still inside the weekend close.

Intelligence freshness uses a 3-day window (`DEFAULT_LIVE_MAX_AGE_MS`). The stored Friday bars still classify as `fresh` on Saturday. That label does not mean the Friday close is present.

### Duplicate, gap, and incomplete-candle protections

These protections are present in the current code:

- `parseOandaCandle()` rejects `complete !== true` as `incomplete`, rejects a forming or future bar when `timeMs + duration > nowMs`, rejects misaligned opens, and requires bid OHLC.
- `acceptOandaCandleList()` skips incomplete bars at the tail and rejects `incomplete_before_complete` if a completed bar follows an incomplete one. Empty completed sets fail as `incomplete` or `empty`.
- `inspectOandaContinuity()` / `validateOandaClosedSeries()` reject duplicate, out-of-order, unexpected gap, incomplete, misaligned, invalid OHLC, and insufficient bars.
- Weekend holes are accepted only when every skipped open falls inside the OANDA New York weekend close (`classifyOandaStep()` = `weekend_closure`).
- Ledger `auditRecords()` rejects mixed account fingerprint, `duplicate_record`, `out_of_order`, and `epoch_identity_invalid`.
- `appendOandaCandle()` treats an identical duplicate as a no-op and rejects a conflicting duplicate. A direct append of a non-weekend hole can start a new epoch.
- `collectOandaForwardCandles()` appends only after the latest accepted candle, skips weekend opens, and refuses `gap`, `out_of_order`, and `epoch_reset_rejected`. It accepts `contiguous` or `weekend_closure` only. It starts no scheduler.

The stored H1/H4 series currently have no internal duplicate, gap, or incomplete bar. The missing Friday bars are a trailing freshness hole after the last stored opens. They are weekday session hours, so they are not a weekend closure.

### Safest recovery after the Forex market reopens

Do not start a continuous collector. Do not fill the hole with fixture candles. Do not call `appendOandaCandle()` directly for the missing Friday bars, because a non-weekend hole can be stored as a new epoch.

Safest later sequence, after a separate authorization:

1. Keep orders disabled and leave the halt fail-closed.
2. Enable only the read-only market-data flag from section 2.
3. Wait until the market has reopened (Sunday 17:00 America/New_York) so Practice candle GETs are available. The missing Friday bars are already completed; they still must be fetched as a contiguous continuation of the current ledger.
4. Run one bounded `collectOandaForwardCandles()` pass with a GET-only Practice transport. That runner requests completed candles after the latest stored open, skips weekend opens, and stops on gap or unexpected candle.
5. Expected fill: H1 2026-12-18 14:00 through 21:00 UTC as contiguous bars, then later Sunday opens as `weekend_closure` after Friday 21:00 UTC. H4 12:00, 16:00, and 20:00 UTC on 2026-12-18 as contiguous bars, then later Sunday H4 opens as `weekend_closure` after Friday 20:00 UTC.
6. Re-read the ledger and require `validateOandaClosedSeries()` success, latest completed opens at or after the Friday close, and no epoch reset.
7. Re-run the five-strategy evaluator on the updated completed bars. Do not change thresholds.

This phase stopped before step 2.

## 4. Signal evaluation findings

The five-strategy evaluator was re-run locally on the existing OANDA ledger at 2026-12-19 07:36 UTC. Strategies and thresholds were unchanged.

Latest stored bars:

| Strategy | H1 2026-12-18 13:00 UTC | H4 2026-12-18 08:00 UTC |
| --- | --- | --- |
| EMA_CROSSOVER | hold / NO_SIGNAL | hold / NO_SIGNAL |
| EMA_TREND | flat / NO_SIGNAL | sell / SELL |
| RSI | hold / NO_SIGNAL | hold / NO_SIGNAL |
| MACD | hold / NO_SIGNAL | hold / NO_SIGNAL |
| EMA_RSI | hold / NO_SIGNAL | hold / NO_SIGNAL |

Classifier: `NO VALID SIGNAL`, reason `ema_trend_only`.  
Final status: `NO_CONFIRMED_SIGNAL`.  
Evidence status: `EVIDENCE_VALID`.  
Buy count 0, sell count 1, no-signal count 9.

`classifyStrategyDecisions()` returns `NO VALID SIGNAL` here for two independent reasons that both apply:

1. There is one entry, and other decisions are `hold` or `flat`.
2. Every entry is `EMA_TREND`. EMA_TREND alone is not confirmation.

`reasonFor()` records `ema_trend_only` because every buy/sell entry is EMA_TREND.

Exact strategy conditions on the latest stored bars:

- H4 EMA_TREND uses the continuous rule: sell while EMA20 < EMA50 < EMA200 and close < EMA20. That condition is true on the H4 bar opening 2026-12-18 08:00 UTC, so the decision is `sell`.
- H1 EMA_TREND is `flat`, so the H1 bar opening 2026-12-18 13:00 UTC is neither the bullish stack with close above EMA20 nor the bearish stack with close below EMA20.
- EMA_CROSSOVER, RSI, MACD, and EMA_RSI are `hold` on both timeframes, so those entry rules did not fire on the latest bars.
- Market intelligence reports a mixed regime. H1 direction is flat and H4 direction is down. Intelligence cannot authorize an order.

Data conditions that keep this from being a current confirmed evaluation:

- The series are valid and above 200 bars, so the result is not `INSUFFICIENT DATA`.
- The ledger stops before the Friday close, so the latest evaluated bars are not the last completed session bars.
- `evaluateOandaReadiness()` keeps `datasetReady: true`, `signalEligible: false`, `candidate: null`, reason `oanda_signal_not_authorized`.

A later confirmed signal would still require a real `CONFIRMED_BUY` or `CONFIRMED_SELL` from the unchanged classifier after the missing completed candles are restored. This phase did not manufacture a signal.

## 5. Quote status explanation

The first-trade audit Practice pricing GET at 2026-12-19 07:33 UTC returned `not_tradeable` in 1 attempt. Bid/ask were not accepted. Quote age could not be classified as fresh.

`parsePracticeEurUsdPrice()` rejects `record.tradeable !== true` as `not_tradeable` before bid, ask, or the 15-second freshness check. The observed failure is therefore the tradeable flag, not a stale-quote rejection.

This is a market-closed condition, separate from API or configuration failure:

| Check | Observation |
| --- | --- |
| Official runtime quote read | blocked earlier by `oanda_disabled` |
| Same-day Practice account summary GET | success; USD NAV/balance 100000; margin used 0; open trades 0 |
| Same-day Practice instrument GET | success for EUR_USD |
| Same-day Practice pricing GET | reached the Practice host; parser reason `not_tradeable` |
| Inspection clock | Saturday 2026-12-19, inside the OANDA weekend close |
| This recovery phase | no new Practice GET |

Account, instrument, and daily-loss reads succeeded in that audit. The quote path reached OANDA and received a pricing payload whose tradeable flag was not true. That matches a closed forex session. It is distinct from `oanda_disabled`, missing credentials, host rejection, timeout, or HTTP failure.

Quote and account freshness requirements for a later weekday read:

- Pricing GET `/v3/accounts/{id}/pricing?instruments=EUR_USD` on the Practice host.
- `tradeable` must be true.
- Bid and ask must be present, ordered, and on the instrument precision grid.
- Quote timestamp must be present, not in the future, and at most `QUOTE_MAX_AGE_MS = 15000`.
- Account summary GET `/v3/accounts/{id}/summary` must parse currency, balance, NAV, unrealized P/L, margin used, and margin available.
- Readiness snapshot treats account, instrument, and quote observations as fresh only inside the same 15-second window.
- USD accounts use conversion rate 1. Daily loss is a separate UTC-day transaction read and is not taken from the quote.

A later market-hours read is required before quote readiness can pass. This phase did not wait for the Sunday open and did not invent a quote. No order was submitted.

## 6. Emergency halt authorization requirements

`readEmergencyHalt()` opened `data/tradexa-demo.db` read-only. Result: `fail_closed`.

The latest `demo_audit_events` row with kind `emergency_halt` is:

- detail: `fail_closed`
- created: 2026-11-20 12:05:14 UTC

That is the only halt event in the inspected window. The database mtime remains 2026-11-20 12:05:14 UTC. This phase did not write the database.

Why the halt is fail-closed:

- `readEmergencyHalt()` returns `separately_cleared` only when the latest halt detail is exactly `separately_authorized_clear`.
- Any other detail, including `fail_closed`, a missing row, or a read error, returns `fail_closed`.
- `interpretEmergencyHalt()` treats missing or unrecognized values as `fail_closed`. It accepts `separately_cleared` or `separately_authorized_clear`.
- Practice execution and authorization reject any halt that is not `separately_cleared` with reason `emergency_halt`.

Documented clear path:

- `recordReadOnlyNote("emergency_halt", detail)` accepts only detail `fail_closed`. Any other detail throws `halt_clear_not_authorized`.
- The clear operation is `recordSeparatelyAuthorizedHaltClear(reference, nowMs)`.
- The reference must match `/^halt_clear_[A-Za-z0-9_]{8,64}$/`. Values such as `clear` or `halt_clear_short` are rejected.
- The store comment states that startup and preflight never call this clear, and that the reference must name a separate authorization.
- A successful clear writes audit detail `separately_authorized_clear`.
- Tests confirm that a cleared halt still leaves `orderAuthorized` false. Clearing the halt does not approve an order.

This phase did not clear or modify the halt.

## 7. Minimum next actions toward Practice readiness

These remain later authorized steps. This recovery phase performed none of them.

1. Keep execution closed. Leave `PRACTICE_ORDER_NETWORK_ENABLED` false and leave all execution flags false.
2. When read-only Practice access is authorized, set only `OANDA_MARKET_DATA_ENABLED=true` as in section 2. Do not request provider cutover.
3. After the Forex market reopens, run one bounded forward fill of the missing completed H1/H4 candles. Do not start a continuous collector.
4. Re-evaluate the five strategies on the restored completed bars. Require a real `CONFIRMED_BUY` or `CONFIRMED_SELL`. Do not treat EMA_TREND alone as confirmation.
5. During market hours, re-read a tradeable EUR_USD Practice quote and accept it only if it is at most 15 seconds old.
6. At that same time, re-read account summary, instrument metadata, daily loss, margin, and open-trade count.
7. Clear the emergency halt only through `recordSeparatelyAuthorizedHaltClear()` with a separately authorized `halt_clear_...` reference. A clear still does not approve an order.
8. Prepare stop, target, and risk percent, then require explicit manual approval.
9. Only after those gates, a later phase may consider Practice order submission. Cutover remains a separate decision.

Current recovery status: the read-only path is identified and documented, and it is still blocked. Runtime OANDA reads remain `oanda_disabled`. The ledger is behind the Friday close. The latest evaluation is `NO_CONFIRMED_SIGNAL`. The Saturday quote was `not_tradeable` because the market is closed. The emergency halt remains `fail_closed`.

## Safety

| Gate | Observation |
| --- | --- |
| `activeProvider` | `jforex` |
| `cutover` | `not_approved` |
| `OANDA_MARKET_DATA_ENABLED` | unset |
| `ordersEnabled` | false |
| `orderAuthorized` | false |
| `executionAvailable` | false |
| `signalEligible` | false |
| `PRACTICE_ORDER_NETWORK_ENABLED` | false |
| Emergency halt | `fail_closed` |
| OANDA ledger | unchanged |
| Broker order | not submitted |
| Collector | not started |
