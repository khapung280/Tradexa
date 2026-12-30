# PHASE 23 — FINAL VERIFICATION

Date: 2026-12-21  
Mode: read-only verification. The dashboard on port 8787 was left running. No order was submitted.

## Verdict

Phase 23 integration is verified. `/api/oanda-readiness` returns actual Practice reader results. The dashboard displays those results. Overall readiness remains `BLOCKED`. Trade ready remains `false`.

## 1. Phase 23 report reviewed

`PHASE_23_OANDA_READINESS_DASHBOARD_REPORT.md` records the empty-input root cause, the reader wiring, fail-closed rules, test results, unchanged ledgers, and remaining first-trade blockers. This verification rechecked those claims against the running server.

## 2. Running endpoint

Server: `http://127.0.0.1:8787`  
Listener PID during verification: `30076`  
The process was not stopped or restarted.

`GET /api/oanda-readiness` returned HTTP 200.  
`POST /api/oanda-readiness` returned HTTP 405 with `No order was sent.`

No token or account identifier appeared in the JSON.

### First live GET, 2026-12-20T22:47:10.148Z

| Field | Result |
| --- | --- |
| Environment | practice, market data enabled, PASS |
| Account | valid, USD, NAV 100000, open trades 0, observation fresh |
| Instrument | EUR_USD valid, precision 5, pip location -4, min size 1, margin rate 0.02, tradeable true |
| Quote | bid 1.06697, ask 1.06747, spread 0.0005, 5 pips |
| Quote time / age | 2026-12-20T22:46:51.250Z, 21296 ms |
| Quote quality | stale, fresh false |
| H1 / H4 | 2026-12-18T21:00:00.000Z / 2026-12-18T16:00:00.000Z |
| Signal | NO_CONFIRMED_SIGNAL, NO VALID SIGNAL, ema_trend_only, EVIDENCE_VALID |
| Daily loss | 0, status valid |
| Risk | SNAPSHOT_INVALID |
| Halt | fail_closed |
| Components | market-data BLOCKED; signal eligibility, risk, provider/cutover, halt, execution BLOCKED |
| Overall | BLOCKED, tradeReady false |

The stale quote stayed visible and blocked. `quoteMaxAgeMs` remained 15000.

### Later live GET, 2026-12-20T22:47:39.118Z

Account NAV 100000, bid 1.06694, ask 1.06746, spread 5.2 pips, quote age 1258 ms, freshness fresh, market-data PASS, overall still BLOCKED, tradeReady false, halt fail_closed.

H4 `2026-12-18T16:00:00.000Z` remains aligned to H1 `2026-12-18T21:00:00.000Z`: the H4 close at 20:00Z is not after the H1 close at 22:00Z.

## 3. Quote-age clock

Quote age is computed after the Practice reads, using `Date.now()` on the live server. `QUOTE_MAX_AGE_MS` is still 15000.

On the later GET:

- Request start `generatedAtUtc`: `2026-12-20T22:47:39.118Z`
- Quote timestamp: `2026-12-20T22:47:39.167Z`
- Age versus request start: **-49 ms**
- Reported `quoteAgeMs`: **1258 ms**
- `quoteFresh`: true
- `future_quote` was not present

The quote arrived after request start. The corrected clock reported a positive age and kept the quote fresh. A request-start clock would have treated that quote as future.

The dashboard refresh at `2026-12-20T22:47:24.202Z` showed the same correction: quote time `2026-12-20T22:47:24.647Z`, quote age `873 ms`, freshness fresh.

## 4. Fail-closed stale and unavailable data

Live stale quote at 21296 ms:

- Observed bid/ask remained visible
- `quoteFresh=false`, `quoteQuality=stale`
- Reader quote `ok=false`, reason `stale_quote`
- Blockers included `stale_quote`
- Market-data component `BLOCKED`
- `tradeReady=false`

Focused tests also confirmed:

- Failed account/instrument/pricing/transaction readers leave NAV, currency, bid, and ask null
- Unavailable quote quality is `unavailable`, not valid
- Empty inputs are not treated as PASS
- Missing signal stays BLOCKED
- Halt `fail_closed` stays BLOCKED

## 5. Dashboard display

The running OANDA readiness page showed actual reader results, not empty placeholders:

- Overall `BLOCKED`, trade ready false
- Practice environment PASS
- USD NAV 100000, open trades 0
- EUR_USD precision 5, pip location -4, tradeable true
- Live bid/ask, spread in pips, quote time, quote age, freshness
- Latest completed H1/H4 timestamps
- Signal `NO_CONFIRMED_SIGNAL`, rejection `ema_trend_only`
- Halt `fail_closed`
- Execution flags false
- Remaining blockers listed

Successful account and quote reads did not mark the page trade-ready.

## 6. Tests and typecheck

```
npx vitest run tests/oanda-practice-readiness-dashboard.test.ts tests/oanda-practice-readiness-report.test.ts tests/oanda-practice-pricing.test.ts
```

Result: 3 files, 29 tests, passed.

```
npx tsc --noEmit
```

Result: passed.

## 7. Ledgers and environment

OANDA Practice ledger `output/oanda-practice-candles/eurusd-bid.jsonl`:

- Size 469736 bytes
- Last write 2026-12-20 22:15:02 UTC
- SHA-256 `e122403758d792c7ebbffe1def7ffb668ce60c15f3589efb9fce74389931e554`

JForex DEMO ledger `output/demo-signal-candles/eurusd-bid.jsonl`:

- SHA-256 `f0b22be44a51799623590eccdb341d299b71566c3ef4ef502ee9fdd9fdf690b2`

Both hashes match the Phase 23 report. No ledger write occurred during verification.

Environment observed, not changed:

- `OANDA_ENVIRONMENT=practice`
- `OANDA_MARKET_DATA_ENABLED=true`
- Token present
- Account ID present
- `PRACTICE_ORDER_NETWORK_ENABLED` is unset in the process environment; the source constant remains `false`

## 8. Safety-state verification

From the live endpoint and source:

| Gate | State |
| --- | --- |
| `ordersEnabled` | false |
| `orderAuthorized` | false |
| `executionAvailable` | false |
| `liveTradingEnabled` | false |
| `PRACTICE_ORDER_NETWORK_ENABLED` | false |
| Emergency halt | `fail_closed` |
| `signalEligible` | false |
| Active provider | `jforex` |
| Cutover | `not_approved` |

Halt was not cleared. Execution was not enabled. Provider cutover was not changed. No order was submitted.

## 9. Actual remaining blockers

The first Practice trade remains blocked:

1. No confirmed signal: `NO VALID SIGNAL` / `ema_trend_only`
2. `signalEligible=false` / `oanda_signal_not_authorized`
3. Active provider `jforex`, cutover `not_approved`
4. Emergency halt `fail_closed`
5. Execution disabled, including `PRACTICE_ORDER_NETWORK_ENABLED=false`
6. No manual authorization
7. Risk snapshot invalid while halt is fail-closed; stop, target, and risk percent are not supplied
8. Quote freshness remains intermittent; a quote older than 15 seconds stays blocked

Verification stopped here. No additional implementation was made.
