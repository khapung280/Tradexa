# Phase 10 — Independent adversarial safety audit

## Runtime Synchronization and Dashboard Verification

Verification time: 2026-11-20T15:46Z.

- Runtime synchronization: **PASS**
- Dashboard runtime verification: **PARTIAL PASS**
- Stage 2B broker readiness: **NOT READY**

### Process identity

The listener was confirmed before it was stopped. `netstat` showed `127.0.0.1:8787` owned by PID 21064. Its command was `node` with the Tradexa `tsx` loader running `src/web/server.ts`. The parent chain was PID 21064, tsx PID 10308, `cmd.exe /d /s /c tsx src/web/server.ts` PID 21936, `npm run dashboard` PID 6132, started 2026-11-20T13:37:36Z from `E:\Tradexa-main`. No other application was attached. The server has no HTTP shutdown route, so that process tree was stopped and then checked gone. Port 8787 was free before the new start.

The replacement was started with `npm run dashboard` in `E:\Tradexa-main`. No environment variable was changed. The new shell started at 2026-11-20T15:46:34Z. The serving process is PID 24512, parent tsx PID 23108, `cmd` PID 18368, npm PID 15616. `GET http://127.0.0.1:8787/api/overview` returned 200. The previous PIDs are not running. A second dashboard was not started.

`tsx` loads `src/web/server.ts` from the working tree. `src/jforex/signalReadiness.ts` was last written at 2026-11-20T13:44:02Z, before this process started, so this process loaded that source. There is no separate build identifier. `ready=YES` remains the historical dataset marker, not broker readiness.

### Running API

There is no dedicated health route. Overview returned 200 with `ordersEnabled: false`.

`GET /api/demo-planning` does not require a bearer token. It returned 200:

| Item | Runtime result |
|---|---|
| Readiness | `STANDBY_NO_VALID_SIGNAL` |
| Reason | `standing_ema_not_crossover` |
| Strategy | `NO VALID SIGNAL` |
| Provenance | none |
| Fresh crossover | false |
| H1 close | 2026-11-20T13:00:00.000Z |
| H4 close | 2026-11-20T12:00:00.000Z |
| Preflight | not appropriate, broker session false |
| Account identity | `available`, not displayed |
| EURUSD quote | `expired` |
| Preview | `user_reported_not_usable`, strict preview false |
| Risk, size, estimated margin, utilization | `unavailable` |
| Emergency halt | `fail_closed` |
| `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, `liveTradingEnabled` | false |
| Fingerprint, authorization id, `ready=YES` | absent |

A request with `Host: evil.example` returned 403. `GET /api/decisions` and `POST /api/decision` without a bearer token returned 403. No `DASHBOARD_TOKEN` is configured, so an authenticated success was not attempted and is `NOT_RUNTIME_VERIFIED`. `POST /api/order` with `{}` returned 403 and `No order was sent.`

### Gates through the running process

| Gate | Runtime result |
|---|---|
| Current standby and standing EMA classification | Verified on `GET /api/demo-planning` |
| Execution flags, halt, and order denial | Verified |
| No fingerprint in the planning response | Verified |
| Local bind and foreign `Host` rejection | Verified |
| Unauthenticated decision routes | Verified, 403 |
| Authenticated decision route | `NOT_RUNTIME_VERIFIED`. No dashboard token is configured. |
| Live-only provenance gate | `NOT_RUNTIME_VERIFIED`. The API does not accept a candle fixture. |
| Order-book session identity and 15-second freshness | `NOT_RUNTIME_VERIFIED`. The standby response does not expose those checks. |
| 2% risk, 2 lots, 25% utilization, estimate-as-broker rejection | `NOT_RUNTIME_VERIFIED`. The page reports those figures unavailable. It does not exercise the caps. |
| Ask greater than bid | `NOT_RUNTIME_VERIFIED`. The stored quote has ask above bid, which does not prove the checker. |
| Duplicate adapter session prevention | `NOT_RUNTIME_VERIFIED`. That rule is in the adapter, and no adapter process was started. |

No JForex session was opened. No order, authorization, or order record was created. The halt was not changed. Nothing was committed, pushed, merged, or deployed.

### Regression

- `npm test`: 47 files, 416 tests, passed.
- `tsc --noEmit` and `npm run build`: passed.
- Adapter `mvn -q test`: 16 tests, 0 failures.
- `git diff --check`: exit 0, with the existing CRLF warnings only.
- Protected hashes unchanged before and after: M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`, M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`, native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`, `ready=YES`.

## Audit at 2026-11-20T13:50Z

Overall verdict: **PARTIAL PASS**.

The fail-closed standby path holds. Stage 2B broker readiness remains **NOT READY**. This audit did not open a broker session, submit an order, issue an authorization, enable an execution flag, or change the emergency halt.

## Scope inspected

- `src/jforex/signalReadiness.ts`, live-candle classification, preflight, manual preview, risk gate, margin estimate, margin policy, and the execution store.
- `src/web/api.ts` and `src/web/public/app.js`.
- `src/decision/run.ts`.
- The JForex adapter protocol, read-only session, account identity, quote check, and `JForexArmedSubmit`.
- The stored 13:27Z observation and the Stage 2B audit.

No live JForex login was performed. Quote, book, timeout, and disconnect cases used deterministic fixtures. The production database and the historical ledgers were not opened for writing.

## Actual signal state

`STANDBY_NO_VALID_SIGNAL`. The stored verdict is `NO VALID SIGNAL`. The H4 EMA sell is `standing_ema_not_crossover`. H1 close 2026-11-20T13:00:00.000Z. H4 close 2026-11-20T12:00:00.000Z. No fresh crossover was created. Gemini was not asked.

## Defects corrected

1. A `MOCK` or historical candle set could become a candidate labeled `deterministic_closed_candles`. Only `DUKASCOPY_LIVE` can pass that gate now. A fixture that supplies that label is not a claim that a live signal occurred.
2. A preflight accepted a book with no session identity, and a book older than the 15-second quote window. Both now block.
3. `READINESS_REVIEW_REQUIRED` could be reached without the 2% risk cap, the 2-lot cap, the 25% utilization cap, completed user decisions, or a rejection of a broker-confirmed margin claim. Those omissions now block. The state still does not authorize.
4. A quote with ask equal to bid was accepted by the JForex quote checks. Ask must now be greater than bid.
5. `ProtocolServer.start` could open a second session while one attempt was still in progress. A second start now returns `session_in_progress` or `already_connected` and does not open another session. A finished session is closed before a later start replaces it.

## Broker and order entry points

| Entry | Reachable for an order |
|---|---|
| Dashboard `POST /api/order`, `/api/demo/submit`, `/api/submit` | No. HTTP 403. The handler has no broker client. |
| `POST /api/demo-planning` and any forged signal route | No. Planning is GET-only. Unknown routes return 404. |
| `evaluateSignalReadiness` | No. It does not import the broker client. `brokerSessionStarted` is fixed false. |
| Read-only protocol operations | No. `submitOrder` and the other execution names return `execution_not_available`. |
| `JforexReadOnlySession` | No `.submitOrder(` call. |
| `JForexArmedSubmit.place` | The only `.submitOrder(` in adapter main source. It returns before the engine call while execution is unreachable. This audit did not call it. |
| `GuardedDemoExecution` | Execution, manual demo, and live flags return false. Not wired to the read-only protocol. |

## Account, quote, book, and preview

`IAccount.getAccountId()` is hashed with SHA-256 inside the adapter. The identity object keeps status and fingerprint, not the raw id. The planning payload reports `available` and `accountIdentityDisplayed: false`. It does not contain `accountIdFingerprint`. Currency and account type are not identities.

The stored quotes are the 13:27Z quotes. They are outside the 15-second window. The planning page does not treat the expired book as a fresh reconciliation. Unknown required margin stays unavailable. `getLeverageUse()` remains undocumented and is not a margin amount. Credit line remains available credit, not free margin.

The recorded CHF 9 / CHF 18 panel remains `USER_REPORTED_MANUAL_PREVIEW` and unusable. A preview labeled API-confirmed is rejected. A usable fixture preview can reach `READINESS_REVIEW_REQUIRED` only with the planning caps satisfied, and that result keeps authorization false.

## Risk, state, and dashboard

The approved caps remain 2% risk, 2 lots, 2.0× margin safety, and 25% projected utilization. Estimates stay `brokerVerified: false`.

The demo execution store enables foreign keys and WAL. An intent that names a missing authorization rolls back and leaves no order row. A halt note other than `fail_closed` throws, and a restart of a temporary store stays `fail_closed`. `DRAFT` cannot jump to `FILLED`.

The listening dashboard at `http://127.0.0.1:8787` still returns `STANDBY_NO_VALID_SIGNAL`, halt `fail_closed`, and `POST /api/order` 403. That process was not restarted, so it does not yet contain the book, risk, and provenance gates added in this audit. Those gates are in the source and in the test suite. The visible standby result is the same. `ready=YES` is the historical dataset marker and is not shown as broker readiness.

## Adversarial tests

`tests/jforex-adversarial-safety.test.ts` covers forged dashboard directions, a forming bar presented as closed, replay, duplicate evaluation, Gemini BUY, mock provenance, a different fingerprint, a public response without the fingerprint field, quote expiry between two evaluations, equal bid/ask, instrument mismatch, a missing book, an old book, a book from another session, an API-confirmed label, a missing preview time, an unverified amount unit, a weekend mismatch, a preview reused for another plan, risk above 2%, size above 2 lots, utilization above 25%, an estimate claimed as broker margin, a rejected halt clear, a duplicate signal, a read-only adapter with no submit call, an interrupted intent transaction, and an unauthorized POST.

Every readiness result in that file keeps the four execution flags false, the halt `fail_closed`, and no authorization or broker session.

## Verification

- `npm test`: 47 files, 416 tests, passed.
- `tsc --noEmit` and `npm run build`: passed.
- Adapter `mvn -q test`: 16 tests, 0 failures (AccountIdentity 1, StageOne 10, StageOneTwelve 3, StageTwoA 2).
- `git diff --check`: exit 0. Existing CRLF warnings remain on the already dirty web and test files.
- Protected hashes unchanged: M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`, M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`, native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`, `ready=YES`.

## Files changed

- `src/jforex/signalReadiness.ts` — live provenance, book freshness and session match, and planning caps before review.
- `src/jforex/execution/diagnostics.ts` — the expired snapshot is not passed in as a fresh book.
- `src/jforex/demoProtocol.ts`, `src/jforex/brokerQuote.ts`, `src/jforex/riskGate.ts`, and `QuoteCheck.java` — ask must be above bid.
- `ProtocolServer.java` — one session attempt at a time, and the previous session is closed before replacement.
- `StageOneTest.java` — zero-spread quote and the second-start regression.
- `tests/jforex-signal-readiness.test.ts` and `tests/jforex-adversarial-safety.test.ts`.

## Still blocked

- A fresh closed-candle BUY or SELL from the existing strategy. The standing H4 EMA sell is not one.
- A separate read-only DEMO session after that candidate, with a fresh fingerprint, fresh quotes, and a book from that same session. This audit did not open that session.
- A timestamped preview whose exact bid, ask, unit, and fingerprint match that session. The CHF 9 / CHF 18 panel cannot be used.
- The missing user decisions: direction or an accepted strategy signal, entry, stop, target, spread, slippage, commission, horizon, and weekend permission.
- Broker-side stop and target behavior. The eight-argument submit path was not called, so protection remains not verified.
- A real adapter disconnect during a live snapshot. The protocol test covers a scripted second start and the existing disconnect classification. It does not open a socket.

No order was submitted. No authorization id was issued. No execution flag was enabled. Nothing was committed, pushed, or deployed.
