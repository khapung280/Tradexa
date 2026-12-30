# PHASE 23 — OANDA READINESS DASHBOARD INTEGRATION

Date: 2026-12-21  
Mode: read-only integration. No order was submitted. Execution stayed disabled.

## 1. Root cause of the empty-input integration

`GET /api/oanda-readiness` already built a structured report, but it always passed `emptyPracticeReadiness(...)`. That helper sets account summary, instrument, quote, and daily loss to `null`.

The Practice GET readers already existed:

- `readPracticeAccountSummary`
- `readEurUsdInstrument`
- `readPracticeEurUsdPrice` / `parsePracticeEurUsdPrice`
- `retrievePracticeUtcDayTransactions`
- `readOandaSignalReport`
- `readEmergencyHalt`

The dashboard endpoint never called them. The page therefore showed missing account and quote fields even when Practice market-data reads were available.

A second display issue appeared after wiring: the request clock was captured before the Practice GETs finished. A quote timestamped during that wait looked like a future quote. Quote age is now measured with a clock read after the Practice responses arrive. The 15-second maximum quote age is unchanged.

## 2. Files changed

- `src/web/api.ts` — `/api/oanda-readiness` now loads the existing read-only readers.
- `src/oanda/practiceReadinessLoad.ts` — new loader that reuses the existing readers and leaves failed components null.
- `src/oanda/practiceReadTransport.ts` — Practice GET transport for summary, instruments, pricing, and transactions. Order paths and the live host stay rejected.
- `src/oanda/practicePricing.ts` — quote observation reuses the existing pricing GET and fail-closed parser so stale quotes can be displayed without being treated as valid.
- `src/oanda/practiceReadinessReport.ts` — adds quote age, spread in pips, H1/H4 timestamps, instrument metadata, reader outcomes, and PASS / BLOCKED / NOT VERIFIED component statuses. `tradeReady` stays false.
- `src/web/public/app.js` — existing OANDA readiness card now renders the live endpoint fields.
- `tests/oanda-practice-readiness-report.test.ts` — dashboard GET test injects a transport and still expects fail-closed empty data when readers fail.
- `tests/oanda-practice-readiness-dashboard.test.ts` — focused wiring, fail-closed, halt, execution, and redaction tests.

No classifier, risk-limit, provider, cutover, halt, ledger, collector, or environment change was made.

## 3. Data sources connected

| Field | Source |
| --- | --- |
| Practice environment | `readOandaConfig` / `OANDA_ENVIRONMENT=practice` |
| Account currency, NAV, open trades | `readPracticeAccountSummary` |
| EUR/USD metadata and pip location | `readEurUsdInstrument` |
| Bid, ask, tradeable, quote time | existing Practice pricing GET and parser |
| Quote age and 15s freshness | quote timestamp versus post-read clock; `QUOTE_MAX_AGE_MS=15000` |
| Spread in pips | `(ask - bid) / 0.0001` |
| Daily realized loss | `retrievePracticeUtcDayTransactions` |
| Latest completed H1/H4 | `readOandaSignalReport` with existing H4-to-H1 close alignment |
| Signal verdict and rejection | existing classifier output; production classifier unchanged |
| Provider and cutover | `resolveCollectionProvider`; active provider remains `jforex`, cutover `not_approved` |
| Emergency halt | `readEmergencyHalt`; remains `fail_closed` unless separately cleared |
| Execution flags | existing closed constants, including `PRACTICE_ORDER_NETWORK_ENABLED=false` |

Failed readers stay unavailable. Missing values stay null. No credential, token, or account identifier is copied into the report.

## 4. Dashboard behavior before and after

Before:

- Status came from an empty snapshot.
- Account currency, NAV, bid, ask, quote age, and spread were missing.
- The page could not show live Practice health.

After, verified on `http://127.0.0.1:8787/` OANDA readiness:

- Overall readiness: `BLOCKED`
- Trade ready: `false`
- Environment: practice, market data enabled, gate PASS
- Account: USD, NAV 100000, open trades 0, observation fresh
- Instrument: EUR_USD, precision 5, pip location -4, tradeable true
- Quote: bid/ask present, spread in pips, positive quote age, freshness fresh when the quote was inside 15 seconds
- Latest completed H1 `2026-12-18T21:00:00.000Z`, aligned H4 `2026-12-18T16:00:00.000Z`
- Signal: `NO_CONFIRMED_SIGNAL`, classifier `NO VALID SIGNAL`, rejection `ema_trend_only`
- Components: market-data PASS on that refresh; signal eligibility, risk, provider/cutover, emergency halt, and execution BLOCKED
- Halt `fail_closed`
- Orders, authorization, execution, live trading, signal eligibility, and Practice order network all false
- Remaining blockers listed, including `ema_trend_only`, `emergency_halt`, and `execution_disabled`

Successful account and quote reads do not mark the system trade-ready.

## 5. Test and typecheck results

Focused tests:

```
npx vitest run tests/oanda-practice-readiness-dashboard.test.ts tests/oanda-practice-readiness-report.test.ts tests/oanda-practice-pricing.test.ts
```

Result: 3 files, 29 tests, passed.

Covered:

- Account and quote reader results are wired into the report
- Failed or empty reader results stay null and are not treated as valid
- Stale quotes remain blocked and keep the observed age
- A quote timestamped after request start is not treated as a future quote
- Missing signal remains blocked
- Emergency halt `fail_closed` remains blocked
- Execution-disabled flags are reported accurately
- Trade readiness stays false when any required gate is blocked
- Credentials and account identifiers are not present in the JSON
- Readiness GET transport rejects order paths, POST, and the live host

Typecheck:

```
npx tsc --noEmit
```

Result: passed.

## 6. Ledgers and safety gates unchanged

OANDA Practice ledger `output/oanda-practice-candles/eurusd-bid.jsonl`:

- Size 469736 bytes
- SHA-256 `e122403758d792c7ebbffe1def7ffb668ce60c15f3589efb9fce74389931e554`

JForex DEMO ledger `output/demo-signal-candles/eurusd-bid.jsonl`:

- SHA-256 `f0b22be44a51799623590eccdb341d299b71566c3ef4ef502ee9fdd9fdf690b2`

Both hashes match the pre-phase values. No ledger write occurred.

Preserved:

- `ordersEnabled=false`
- `orderAuthorized=false`
- `executionAvailable=false`
- `liveTradingEnabled=false`
- `signalEligible=false`
- `PRACTICE_ORDER_NETWORK_ENABLED=false`
- Emergency halt `fail_closed`
- Active provider `jforex`
- Cutover `not_approved`
- Quote max age 15 seconds
- Production classifier unchanged

No order was submitted. No cutover was approved. Halt was not cleared. No manual authorization was generated. Collectors were not started.

## 7. Remaining blockers to the first Practice trade

The first Practice trade is still blocked:

1. No confirmed signal. Current classifier result is `NO VALID SIGNAL` / `ema_trend_only`.
2. `signalEligible` remains false. OANDA provenance is not authorized.
3. Active provider remains `jforex`. Cutover remains `not_approved`.
4. Emergency halt remains `fail_closed`.
5. Execution flags remain false. `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
6. No manual authorization exists.
7. Risk assessment still lacks a supplied stop, target, and risk percent. This report does not choose them.
8. Quote freshness remains intermittent. A quote older than 15 seconds stays blocked.

This phase only connected the read-only dashboard. It did not attempt a Practice trade.
