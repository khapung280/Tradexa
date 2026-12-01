# Phase 10 Stage 2B — Comprehensive DEMO Readiness Audit

## Update 2026-11-20T13:38Z — signal-driven readiness

Overall verdict: **PASS** for the fail-closed signal workflow. Stage 2B broker readiness remains **NOT READY**. This is not an execution clearance.

The stored closed-candle strategy result is still `NO VALID SIGNAL`. The new evaluator returns `STANDBY_NO_VALID_SIGNAL` with `standing_ema_not_crossover`. No broker session was opened for this update, because a read-only preflight is not appropriate without a fresh closed-candle candidate. No manual preview was requested. No trade plan, authorization, or order was created.

### What changed

- `src/jforex/signalReadiness.ts` evaluates standby, a signal candidate, a blocked preflight, a required preview, and a review-required result. It does not import the broker client and does not call an order API. `READY_TO_EXECUTE` is not a state. Every result keeps `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled` false, and the halt at `fail_closed`.
- `src/jforex/execution/diagnostics.ts` publishes that result on the planning payload. The current observation is evaluated with `preflightRequested: false`, so the page does not start a session.
- `src/jforex/lastReadOnlyObservation.ts` keeps the 13:27Z decisions used by that evaluation. The H4 EMA trend sell remains a standing alignment.
- `src/web/public/app.js` shows the readiness state, the crossover result, and the phrases `DEMO PLANNING ONLY`, `NO ORDER SUBMISSION`, and `LIVE TRADING UNAVAILABLE`.
- `services/dukascopy-demo-adapter` `ProtocolServer.start` now waits until the session attempt returns before it sends the start response. The previous wait could return after the first status and miss a disconnect written immediately afterward. No order method was added.
- `tests/jforex-signal-readiness.test.ts` covers the standby, standing-EMA, stale, forming, provenance, Gemini, duplicate, quote, identity, book, preview, authorization, halt, and execution-flag cases with mocks.

### Actual readiness

| Item | Result |
|---|---|
| Readiness state | `STANDBY_NO_VALID_SIGNAL` |
| Strategy verdict | `NO VALID SIGNAL` |
| Fresh crossover | false |
| Provenance | none; no candidate was recorded |
| H1 / H4 close | 2026-11-20T13:00:00.000Z / 2026-11-20T12:00:00.000Z |
| Read-only preflight | not requested |
| Broker session this update | none |
| Preview | previous user-reported panel remains unusable |
| Account identity | status available in the 13:27Z observation; raw id and fingerprint are not on the planning page |
| Execution flags | all false |
| Emergency halt | `fail_closed` |
| Records written by the evaluator | 0 |

### Verification

- `npm test`: 46 files, 411 tests, passed.
- `tsc --noEmit` and `npm run build`: passed.
- Adapter `mvn -q test`: 15 tests, 0 failures after the start-response wait was fixed (AccountIdentity 1, StageOne 9, StageOneTwelve 3, StageTwoA 2). The first run failed one disconnect assertion because of the race; the assertion was not weakened.
- `git diff --check`: exit 0. Existing CRLF warnings remain on the already dirty web and test files.
- Protected hashes unchanged: M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`, M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`, native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`, `ready=YES`.
- The dashboard process was restarted and `GET /api/demo-planning` returned `STANDBY_NO_VALID_SIGNAL`, preflight not appropriate, no broker session, halt `fail_closed`, and all execution flags false. `POST /api/order` returned 403. The Demo planning page shows the same standby state, the three planning restrictions, and no order control.

No order was submitted. No authorization id was issued. No execution flag was enabled. Nothing was committed, pushed, or deployed.

### Remaining blockers

- A fresh closed-candle BUY or SELL candidate from the existing strategy. The standing H4 EMA sell is not that candidate.
- After such a candidate, a separate read-only DEMO session with a fresh account fingerprint, fresh quotes, and a reconciled order book.
- A timestamped preview whose exact bid, ask, amount unit, and fingerprint match that session. The recorded CHF 9 / CHF 18 panel cannot be used.
- The missing user decisions: direction or an accepted strategy signal, entry type, stop, target, risk, spread, slippage, commission, holding horizon, and weekend permission.
- A separate authorization. A preview match, if one is later produced, stays `READINESS_REVIEW_REQUIRED` and does not authorize an order.

## Update 2026-11-20T13:27Z — account identity and dashboard restart

Overall verdict: **PARTIAL PASS**. Stage 2B remains **NOT READY**.

`IAccount.getAccountId()` is a documented method and this session received an identifier. The raw value is not stored, logged, or shown. The read-only adapter keeps a SHA-256 fingerprint only. Currency and account type are not accepted as an identity. The user-reported CHF 9 / CHF 18 panel remains unusable. No order was submitted, no authorization id was issued, and the emergency halt was not cleared.

### A. Verdict

PARTIAL PASS. The account-identity gap in the adapter is closed, and the local dashboard on port 8787 now serves this source. Stage 2B is not ready: the manual preview is incomplete, the new quotes are already outside the 15-second window, the strategy has no valid signal, and the user decisions are missing.

### B. Account identity

`com.dukascopy.api.IAccount` exposes `getAccountId()`. The read-only session calls it. A blank or failed call is `ACCOUNT_ID_UNAVAILABLE`. A present value is hashed with SHA-256 UTF-8 before it leaves the adapter. The JSON payload contains `accountIdStatus` and `accountIdFingerprint` only. This session's status was `available`, and the fingerprint was present. The fingerprint is not written into this report or the dashboard. `getUserName()` is not called. A preview or authorization that carries `CHF`, `DEMO`, or any non-fingerprint value is rejected. A different fingerprint does not match.

The planning page reports the status and does not hold the fingerprint, so a preview still cannot be matched from the page alone.

### C. Broker observation

Received at 2026-11-20T13:27:11.145Z. The session stopped cleanly. Process, user, and machine environments were unchanged. Credentials were not printed.

| Item | Value |
|---|---|
| Account type | DEMO |
| Currency | CHF |
| State | OK |
| Global account | false |
| Account id status | available, not displayed |
| Equity | CHF 10,000, fresh at observation |
| Used margin | 0 |
| Leverage | 100 |
| Weekend leverage | 50 |
| Account observed | 2026-11-20T13:27:05.629Z |
| EURUSD bid / ask | 1.09979 / 1.09983 |
| EURUSD broker time | 2026-11-20T13:27:09.786Z |
| EURUSD age at receipt | 126 ms |
| USDCHF bid / ask | 0.83767 / 0.83777 |
| USDCHF broker time | 2026-11-20T13:27:09.734Z |
| EURUSD filled / pending | 0 / 0 |
| API required margin | unavailable |
| `orderAuthorized` | false |

The quotes were fresh at receipt. They are now expired for authorization. They do not match the approximate panel price of 1.0983. The 13:17Z and 13:06Z quotes are older and are not reused.

### D. Manual preview

Classification remains `USER_REPORTED_MANUAL_PREVIEW`: EURUSD, 1,000 displayed units, CHF 9 normal, CHF 18 weekend, approximate price 1.0983, approximate spread 0.4 pips. Capture time and exact bid/ask were not supplied. It is not API-confirmed and `usableForCurrentPreflight` is false. CHF 9 and CHF 18 are not estimator constants. A filled user-reported record is still rejected. An estimate cannot be labeled API-confirmed. A timestamped UI preview must match account fingerprint, instrument, amount, verified unit, scenario, exact quotes, timestamps, and preview identity. A match still does not authorize an order.

### E. Market and strategy

In-memory closed bars from this session: H1 valid, close 2026-11-20T13:00:00.000Z. H4 valid, close 2026-11-20T12:00:00.000Z. Verdict: **NO VALID SIGNAL**. H1 EMA trend is flat. H4 EMA trend is a standing sell, not a fresh crossover. The other four rules hold on both timeframes. The stored cache was not overwritten. It still says retrieved at 2026-11-20T12:36:25.991Z.

### F. Risk and margin

Approved policy unchanged: safety factor 2.0, utilization ceiling 25%, scope `DEMO_PLANNING_AND_TESTING_ONLY`, maximum risk 2%, maximum size 2 lots. `validateDemoPreflight` still returns `orderAuthorized: false`, `executionAvailable: false`, and `NOT_AUTHORIZED`. Estimated margin is not broker-confirmed. API required margin remains unavailable.

### G. User decisions still missing

Direction, entry type, entry price, stop-loss, take-profit, selected risk percentage, spread treatment, slippage, commission, holding horizon, and weekend permission. The planning page now states each one in a sentence. None was selected.

### H. Execution safety

No DEMO, test, or mock order was sent to the broker. The session used start, status, account, instrument, subscribe, bars, and stop. `IEngine.submitOrder` was not called. `JForexArmedSubmit` was not constructed. No authorization id was issued. `orderAuthorized`, `executionAvailable`, `liveTradingEnabled`, and `manualDemoExecutionEnabled` remain false. The halt detail is still `fail_closed`, created at 1795176314722, with 0 authorizations. Phase 9 remains shadow mode.

### I. Dashboard

The previous listener was the Tradexa process `src/web/server.ts` from this repository. That process was stopped and started again. `http://127.0.0.1:8787/api/demo-planning` and `/app.js` now serve this source: the CHF 9 / CHF 18 observation, `USER_REPORTED_MANUAL_PREVIEW`, unusable, account identity `available` and not displayed, quote 1.09979 / 1.09983 with freshness `expired`, strategy `NO VALID SIGNAL`, the missing-decision sentences, halt `fail_closed`, and execution flags false. `POST /api/order` returned 403. The fingerprint is not in the response.

### J. Tests

| Command | Result |
|---|---|
| `npm test` | 45 files, 404 tests passed |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |
| Adapter `mvn -q test` | 15 tests, 0 failures (AccountIdentity 1, StageOne 9, StageOneTwelve 3, StageTwoA 2) |
| Downloader compile | Not rerun. The downloader was not changed. |
| `git diff --check` | exit 0. Existing CRLF warnings remain on the tracked web and test files. |

### K. Protected integrity

Before and after this update:

- M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`
- Native ready file first line: `ready=YES`

`.env` and `data/tradexa.db` were not modified. The historical archive was not rebuilt.

### L. Git status

The tree is dirty and uncommitted. Tracked modifications: `src/web/api.ts`, `src/web/public/app.js`, `src/web/public/index.html`, `tests/dashboard.test.ts`, `tests/decision.test.ts`, `tests/risk.test.ts`. Untracked areas include `docs/`, `src/jforex/`, `services/dukascopy-demo-adapter/`, the JForex tests, and the loose downloader files. No commit, push, merge, or deploy was made.

### M. Remaining blockers

| Category | Status |
|---|---|
| Engineering | The adapter now retrieves and fingerprints `getAccountId()`. No suite failure remains. The planning page does not keep the fingerprint. |
| Broker and preview | The 13:27Z quotes are expired. The panel has no capture time and no exact bid/ask. API required margin is unavailable. A preview cannot be matched without the live fingerprint. |
| User decisions | Direction, entry type, entry price, stop, target, risk percentage, spread treatment, slippage, commission, holding horizon, and weekend permission. |
| Market signal | NO VALID SIGNAL |

## Previous update 2026-11-20T13:17Z — preview workflow and a new read-only session

Overall verdict: **PARTIAL PASS**. Stage 2B remains **NOT READY**.

The manual preview workflow now rejects an incomplete or user-reported panel with a specific blocker for each missing field. The recorded CHF 9 / CHF 18 observation stays `USER_REPORTED_MANUAL_PREVIEW` and is not usable. One new read-only DEMO session succeeded and stopped. No authorization id was issued. No order was submitted. `IEngine.submitOrder` was not invoked. The emergency halt was not cleared.

### 1. Verdict

PARTIAL PASS. The engineering controls hold and the fresh read-only path works. Stage 2B is not ready because the manual preview is incomplete, the fresh quotes are already outside the 15-second authorization window, the strategy has no valid signal, and the user decisions are still missing.

### 2. Repository changes in this update

- `src/jforex/manualPreviewCapture.ts` records a preview and returns one blocker per missing or mismatched field. A user-reported source, an estimated margin, and a manual record labeled broker-API-confirmed all stay unusable. A complete timestamped UI preview can match one plan and still cannot authorize an order.
- `src/jforex/lastReadOnlyObservation.ts` stores the 13:17Z read-only snapshot. It is evidence, not a live quote.
- `src/jforex/firstOrderReadiness.ts` and `src/jforex/execution/authorization.ts` bind preview identity, account identity, amount unit, verification status, and source classification. Changing any of those changes the authorization hash.
- `src/jforex/execution/diagnostics.ts`, `src/web/api.ts`, and `src/web/public/app.js` show the four readiness categories, the preview blockers, the stored quote times, and the freshness of that snapshot.
- Regression coverage is in `tests/jforex-manual-preview-capture.test.ts` and the updated execution, guarded-demo, first-order, and dashboard tests.

No risk limit, margin policy number, Phase 9 decision, or estimator constant was changed. CHF 9 and CHF 18 are not in the estimator.

### 3. Fresh broker observation

The dedicated credential names and the two read-only flags were absent from the process, user, and machine environments before and after this session. Legacy names were present in the process and user environments and absent from the machine environment. `readOnlyLoginEnvironment` copied them onto a new object. The two flags were set only on that object. The parent environment was not modified. Values were not printed. The session shut down with connection `stopped`.

Received at 2026-11-20T13:17:56.544Z:

| Item | Value |
|---|---|
| Account type | DEMO |
| Currency | CHF |
| State | OK |
| Global account | false |
| Account identity | Not present in the read-only payload |
| Equity | CHF 10,000, fresh at observation |
| Used margin | 0 |
| Leverage | 100 |
| Weekend leverage | 50 |
| Account observed | 2026-11-20T13:17:52.206Z |
| EURUSD bid / ask | 1.09932 / 1.09935 |
| EURUSD broker time | 2026-11-20T13:17:51.613Z |
| EURUSD age at receipt | 3,912 ms |
| USDCHF bid / ask | 0.83862 / 0.83871 |
| USDCHF broker time | 2026-11-20T13:17:51.509Z |
| EURUSD filled / pending | 0 / 0 |
| API required margin | unavailable |
| `orderAuthorized` | false |

### 4. Quote freshness

Both quotes were fresh at receipt and inside the 15-second rule at that moment. They are already outside that window. They are not an authorization quote. They do not match the user-reported approximate price of 1.0983 or the approximate 0.4 pip spread. The 13:06Z quotes are older and are not reused.

### 5. Manual preview

| Field | Recorded value |
|---|---|
| Classification | `USER_REPORTED_MANUAL_PREVIEW` |
| Instrument | EURUSD |
| Displayed amount | 1,000 displayed units |
| Account currency | CHF |
| Normal margin | CHF 9 |
| Weekend margin | CHF 18 |
| Approximate price | 1.0983 |
| Approximate spread | 0.4 pips |
| Capture timestamp | Not supplied |
| Exact bid and ask | Not supplied |
| Usable for current preflight | No |
| Broker API confirmed | No |

The strict checker returns `user_reported_preview_not_authorization_input` even if the other fields are filled. It also reports the missing timestamp, exact quotes, account identity, verified amount unit, margin scenario, and preview identity. A different amount cannot reuse this record. A timestamped UI preview is a separate classification. Estimated margin stays estimated. This observation was not relabeled.

### 6. Strategy

In-memory closed bars from this session, after the existing zero-volume filter: H1 valid, 324 bars, close 2026-11-20T13:00:00.000Z. H4 valid, 226 bars, close 2026-11-20T12:00:00.000Z. Verdict: **NO VALID SIGNAL**.

H1: EMA crossover hold, EMA trend flat, RSI hold, MACD hold, EMA plus RSI hold. H4: EMA crossover hold, EMA trend sell, RSI hold, MACD hold, EMA plus RSI hold. The H4 trend state is a standing stack, not a fresh crossover. No direction, entry, stop, or target was created. The stored cache `data/jforex-live/eurusd-closed-bars.json` was not overwritten. It still says retrieved at 2026-11-20T12:36:25.991Z.

### 7. Risk and margin

The approved policy is unchanged: safety factor 2.0, utilization ceiling 25%, scope `DEMO_PLANNING_AND_TESTING_ONLY`, maximum risk 2%, maximum size 2 lots. No new trade plan was calculated. Estimated margin is not broker-confirmed. Planning results stay `orderAuthorized: false`, `executionAvailable: false`, and `NOT_AUTHORIZED`.

### 8. Engineering blockers

None that fail the current suite. The read-only adapter still does not expose an account identifier. The preview checker treats that as `account_identity_missing` and does not invent one. Execution remains disabled. The dashboard process on port 8787 was not restarted, so that process does not yet show this update.

### 9. Broker and preview blockers

The 13:17Z snapshot is not current for authorization. API required margin is unavailable. The user-reported panel has no capture timestamp and no exact bid or ask. Account identity is unavailable, so a preview cannot be matched to an account. The amount unit is still the displayed label, not a verified base-unit amount.

### 10. User decisions still missing

Direction, entry type, entry price, stop-loss, take-profit, selected risk percentage, spread treatment, slippage, commission, holding horizon, and weekend permission. These stay explicit blockers. No default was selected.

### 11. Tests

| Command | Result |
|---|---|
| `npm test` | 45 files, 404 tests passed |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |
| Adapter `mvn -q test` | 14 tests, 0 failures (StageOne 9, StageOneTwelve 3, StageTwoA 2), reports written 20-Nov-26 19:04 |
| Downloader compile | Not rerun. The downloader was not changed. |
| `git diff --check` | exit 0. Existing CRLF warnings remain on the tracked web and test files. |

### 12. Protected hashes

- M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`
- Native ready file first line: `ready=YES`

`.env` and `data/tradexa.db` were not modified. The historical archive was not rebuilt.

### 13. Emergency halt

`data/tradexa-demo.db` remains read-only in this check. Latest halt detail `fail_closed`, created at 1795176314722. Counts: 0 intents, 0 authorizations, 0 broker orders, 0 positions, 0 reconciliations, 3 audit events, 1 account snapshot. Foreign keys on. Journal WAL. The halt was not cleared.

### 14. Execution

No DEMO order, test order, or mock order was sent to the broker. The read-only session used start, status, account, instrument, subscribe, bars, and stop. `IEngine.submitOrder` was not called. `JForexArmedSubmit` was not constructed. `liveTradingEnabled`, `manualDemoExecutionEnabled`, `executionAvailable`, and `orderAuthorized` remain false. Phase 9 remains shadow mode.

### 15. Git status

The tree is dirty and uncommitted. Tracked modifications include `src/web/api.ts`, `src/web/public/app.js`, `src/web/public/index.html`, `tests/dashboard.test.ts`, `tests/decision.test.ts`, and `tests/risk.test.ts`. Untracked areas include `docs/`, `src/jforex/`, `services/dukascopy-demo-adapter/`, the JForex tests, and the loose downloader files. No commit, push, merge, or deploy was made.

### Current area classification

| Area | Result |
|---|---|
| Read-only DEMO connection | PASS at 13:17Z, then stopped |
| Account verification | PASS at that observation, not current for authorization |
| Live market quotes | PASS at receipt, now expired for authorization |
| Closed-candle integrity | PASS on the in-memory read |
| Strategy validity | NO VALID SIGNAL |
| Risk calculations | PASS |
| Margin policy | ESTIMATED |
| Manual broker preview | RECORDED, strict requirement not satisfied |
| User trading inputs | MISSING |
| Authorization integrity | PASS |
| Database reliability | PASS |
| Emergency halt | FAIL-CLOSED |
| Execution isolation | PASS |
| Dashboard protection | PASS in tests. The process on port 8787 was not restarted |
| Historical data integrity | PASS |
| Automated tests | PASS |

## Previous update 2026-11-20T13:06Z — manual preview and one read-only session

Overall verdict: **PARTIAL PASS**. Stage 2B remains **NOT READY**.

The user-reported New Order observation is recorded as `USER_REPORTED_MANUAL_PREVIEW`. It does not satisfy the strict preview requirement. One read-only DEMO session succeeded. No order was submitted, no authorization id was issued, and the emergency halt was not cleared.

### Recorded observation

| Field | Value |
|---|---|
| Classification | `USER_REPORTED_MANUAL_PREVIEW` |
| Instrument | EURUSD |
| Displayed amount | 1,000 displayed units. The unit semantics are not verified beyond that label. |
| Account currency | CHF |
| Required margin | CHF 9 |
| Weekend required margin | CHF 18 |
| Approximate price | 1.0983 |
| Approximate spread | 0.4 pips |
| Source | User-reported JForex DEMO New Order panel |
| Capture timestamp | Not supplied |
| Exact bid and ask | Not supplied |
| Usable for current preflight | No |
| Broker-confirmed by API | No |

CHF 9 and CHF 18 are the displayed values in this report. They are not estimator constants. The margin estimator does not import this observation. A preview carrying this classification is rejected as `user_reported_preview_not_authorization_input`, including when the other fields are filled in. A different amount does not reuse it.

Earlier manual cells for 10,000 and 100,000 EUR remain separate historical references.

### Fresh read-only session

The dedicated credential names and the two read-only flags were still absent from the process, user, and machine environments. `readOnlyLoginEnvironment` copies legacy names onto a new object and does not set the flags or mutate the parent. This session set the two flags only on that object, passed it to the existing read-only client, and left the process environment untouched. The values were not printed. The session shut down with connection `stopped`.

Observed at 2026-11-20T13:06:13.005Z:

- Account type DEMO, currency CHF, state OK, `isGlobal()` false.
- Equity CHF 10,000, fresh at observation. Used margin 0. Leverage 100. Weekend leverage 50.
- `orderAuthorized` false.
- EURUSD bid 1.09888, ask 1.09890. Broker time 2026-11-20T13:06:11.943Z. Age at receipt 2,107 ms. Source `dukascopy_jforex_demo`. Status valid at receipt.
- USDCHF bid 0.8395, ask 0.8396. Broker time 2026-11-20T13:06:11.445Z. Present on the same instrument snapshot. API required margin: unavailable.
- EURUSD book: 0 filled, 0 pending, filled API amount 0, tradable.

These quotes were fresh at receipt and are already outside the 15-second authorization window. They do not match the user-reported approximate price of 1.0983 or the approximate 0.4 pip spread. The user-reported margin is not matched to this quote.

### Preserved limits

Strategy result remains **NO VALID SIGNAL**. This session did not create a direction, entry, stop, target, or risk percentage. Phase 9 stays shadow mode. The approved policy is unchanged: safety factor 2.0, utilization ceiling 25%, scope `DEMO_PLANNING_AND_TESTING_ONLY`, maximum risk 2%, maximum size 2 lots. Planning results stay `orderAuthorized: false`, `executionAvailable: false`, and `NOT_AUTHORIZED`.

Missing user decisions: direction, entry type, entry price, stop, target, selected risk percentage, spread treatment, slippage, commission, holding horizon, and weekend permission.

The dashboard planning payload shows the user-reported CHF 9 / CHF 18 figures, the missing timestamp, the missing exact quote, `usableForCurrentPreflight: false`, strategy `NO VALID SIGNAL`, execution `NOT_AUTHORIZED`, and the halt. The running dashboard process was not restarted.

### This update's verification

`npm test`: 44 files, 400 tests passed. `npx tsc --noEmit` and `npm run build` passed. Protected hashes and `ready=YES` still match. `.env` and `data/tradexa.db` were not modified. The downloader and the Java adapter were not changed in this update, so they were not recompiled. Nothing was committed.

## Prior audit at 2026-11-20T12:51Z

The sections below are the earlier audit. Its statement that no fresh session was opened is historical. The 13:06Z session above supersedes that connection blocker.

## A. Executive verdict

Overall verdict at 12:51Z: **PARTIAL PASS**. Stage 2B was **NOT READY**.

The fail-closed controls, authorization binding, closed-candle checks, and test suite held. A first DEMO order was blocked. That pass did not open a JForex session. Legacy names were not mapped in that pass. No authorization id was issued. The emergency halt remained fail-closed.

## B. Repository baseline

Starting tracked modifications:

- `src/web/api.ts`
- `src/web/public/app.js`
- `src/web/public/index.html`
- `tests/dashboard.test.ts`
- `tests/risk.test.ts`

Starting untracked areas included `docs/`, `src/jforex/`, `services/dukascopy-demo-adapter/`, the JForex tests, and the loose downloader files `DukascopyDownloader.java`, `DukascopyDownloader.backup.java`, `classpath.txt`, and `com/`. Those loose files were left untouched.

This audit changed the files listed in section D. The working tree was not cleaned, reverted, committed, or pushed.

## C. Verified implementation

Inspected the canonical preflight (`validateDemoPreflight`), the bound authorization hash, the guarded mock path, the demo database halt, the read-only adapter, Phase 9 (`src/decision/run.ts`), and the dashboard order routes.

Confirmed in source and tests:

- `validateDemoPreflight` always returns `orderAuthorized: false`, `executionAvailable: false`, and `status: NOT_AUTHORIZED`.
- Phase 9 hardcodes `finalClassification: "WAIT"` and `actionable: false`. An AI payload that says BUY or SELL does not change that.
- `src/**/*.ts` does not call `.submitOrder(`, `executionReachable(`, or `JForexArmedSubmit`.
- The Java read-only protocol and session do not reference `JForexArmedSubmit`. The only `.submitOrder(` in the adapter remains inside `JForexArmedSubmit`, which returns before that call while `executionReachable()` is false. This audit did not construct that class or call that method.
- Dashboard `POST /api/order`, `POST /api/demo/submit`, and `POST /api/submit` return 403 and `ordersEnabled: false`.
- The demo database at `data/tradexa-demo.db` is separate from `data/tradexa.db`. Foreign keys are on and the journal is WAL. Counts at audit time: 0 intents, 0 authorizations, 0 broker orders, 0 positions, 0 reconciliations, 3 audit events, 1 account snapshot. The latest halt detail is `fail_closed`.
- Approved policy values are unchanged: safety factor 2.0, utilization ceiling 25%, scope `DEMO_PLANNING_AND_TESTING_ONLY`, maximum risk 2%, maximum size 2 lots, live trading false.

## D. Remediation performed

| File | Problem | Fix | Regression |
|---|---|---|---|
| `src/jforex/preflight.ts`, `src/jforex/positionPlan.ts` | A plan could pass the calculation gates without an explicit entry type or weekend permission. Missing choices were collapsed into a generic risk failure. | `missingUserDecisions` names direction, entry type, holding horizon, weekend permission, risk percent, spread treatment, slippage, commission, stop, and target. An inconsistent horizon and weekend permission is `horizon_margin_inconsistent`. The result stays `NOT_AUTHORIZED`. | `tests/jforex-preflight.test.ts` |
| `src/jforex/firstOrderReadiness.ts`, `src/jforex/execution/authorization.ts` | A broker preview was not bound to the instrument, margin scenario, or the same EURUSD and USDCHF prices. | A preview must be EURUSD, must name `normal` or `weekend`, and must match the plan quotes and scenario. The hash includes entry type, preview instrument, and preview scenario. | `tests/jforex-execution.test.ts`, `tests/jforex-first-order-readiness.test.ts`, `tests/jforex-guarded-demo.test.ts` |
| `src/jforex/execution/guardedDemo.ts` | The binding hash did not include the intent identity. | `clientOrderId` and `idempotencyKey` are part of `bindingHash`. A different identity is `authorization_parameter_mismatch`. | guarded demo replay test |
| `src/jforex/execution/store.ts`, `src/web/api.ts`, `src/jforex/execution/diagnostics.ts`, `src/web/public/app.js` | The planning page did not show the stored halt, and a corrupt halt was only covered inside the store class. | `readEmergencyHalt` is read-only. A missing, unreadable, or unexpected detail is fail-closed. The planning payload reports that state and `userTradingInputs: "missing"`. | halt restart test, `tests/dashboard.test.ts` |
| `src/jforex/liveCandles.ts`, `ClosedBarSeries.java` | `getBars` can return zero-volume flat bars for hours with no trade. Those bars were kept as if they were traded candles. | Volume 0 is omitted before the continuity check. A remaining hole is still a weekend closure only when it is Friday to Sunday or Monday and 20 to 72 hours. Any other hole is `excessive_gap`. | `tests/jforex-live-candles.test.ts`, `StageOneTwelveTest` |
| `src/jforex/liveCandles.ts` | Crossover and standing-stack behavior was not pinned by a direct test. | `classifyStrategyDecisions` is explicit. A standing EMA stack, a lone trend state, and an H1/H4 disagreement do not become a candidate. | `tests/jforex-strategy-signals.test.ts` |
| `tests/decision.test.ts` | The AI override case was indirect. | A schema-shaped BUY and a schema-shaped SELL both stay `WAIT`, not actionable, with levels `NOT AVAILABLE`. | `tests/decision.test.ts` |

No strategy threshold, risk formula, policy number, or Phase 9 decision was changed to produce a signal.

## E. Broker observations

No fresh broker connection was made in this audit.

Blocker: `JFOREX_DEMO_USERNAME`, `JFOREX_DEMO_PASSWORD`, `TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED`, and `TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED` are absent from the process, user, and machine environments. The existing client copies only those dedicated names. The legacy `JFOREX_USERNAME` and `JFOREX_PASSWORD` names are present and were not copied or printed.

Historical, not reusable as a current quote: the Stage 1.12 read at 2026-11-20T12:36:23.256Z reported DEMO, CHF, `isGlobal()` false, state OK, equity CHF 10,000, used margin 0. EURUSD was 1.09804/1.09808 and USDCHF was 0.84094/0.84100. Those quotes are outside the 15-second window.

The ignored cache `data/jforex-live/eurusd-closed-bars.json` was retrieved at 2026-11-20T12:36:25.991Z with provenance `DUKASCOPY_LIVE`. It was not overwritten. An offline recheck with the new zero-volume rule dropped 96 hourly placeholders and 77 four-hour placeholders. The remaining series was valid at that retrieval time: 324 H1 bars and 226 H4 bars, both closing at 2026-11-20T12:00:00.000Z.

## F. Strategy result

Offline recheck of that stored cache, using only the bars that had volume: **NO VALID SIGNAL**.

On the latest closed bar, H1 and H4 agree on the same non-entry state:

- EMA 20/50 crossover: hold
- EMA 20/50/200 continuous trend: sell
- RSI: hold
- MACD: hold
- EMA plus RSI: hold

The trend result is a standing bearish stack, not a new crossover. No direction, entry, stop, or target was created. This is not a fresh broker evaluation.

## G. Risk and margin

No new trade plan was calculated, because the required user inputs are absent and there is no fresh quote.

Source classification for a future plan remains `ESTIMATED` until a matching manual preview exists. Historical manual cells (CHF 9/18, 92/185, and 923/1,846) are not constants and were not hardcoded. The canonical preflight still applies the approved 2.0 safety factor and 25% utilization ceiling when those inputs are omitted, and it rejects any other supplied pair. `brokerVerifiedMargin` stays false.

## H. Missing requirements

1. Engineering blockers: none that fail the current suite. The running dashboard process on port 8787 was not restarted, so its page does not yet show the new halt line until that process is restarted by the user.
2. Broker and preview blockers: fresh read-only login is blocked by the missing dedicated names and flags. Manual preview status is `MANUAL_PREVIEW_REQUIRED`. The desktop helper was not used, and nothing was clicked.
3. User decisions: direction, entry type, entry price, stop, target, selected risk percentage, spread treatment, slippage, commission, holding horizon, and weekend permission.
4. Market-signal blocker: the last stored closed candles do not produce an agreed fresh entry.
5. External dependency: a broker account id is not part of the bound hash because the inspected account payload does not supply one. Account type and currency are bound.

## I. Execution safety

- No order was submitted.
- `IEngine.submitOrder` was not invoked.
- `JForexArmedSubmit` was not constructed by this audit.
- `executionReachable()` was not called by this audit. Existing adapter tests still call it only to prove it returns false.
- `liveTradingEnabled`, `manualDemoExecutionEnabled`, and `executionAvailable` remain false.
- Phase 9 remains shadow mode. Decisions stay non-actionable.
- The recorded halt was not cleared. A missing record, a garbage detail, and a restart all stay fail-closed. An ordinary audit note cannot write a clear.

## J. Tests

| Command | Result |
|---|---|
| `npm test` | 43 files, 399 tests passed |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |
| Adapter `mvn -q test` | 14 tests, 0 failures (StageOne 9, StageOneTwelve 3, StageTwoA 2) |
| Downloader `mvn -q -DskipTests compile` | passed. Downloader JUnit was not run. |
| `git diff --check` | exit 0. Existing CRLF warnings remain on the tracked web and test files. |

## K. Protected integrity

Before and after this audit:

- M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`
- Native ready file first line: `ready=YES`

`.env` and `data/tradexa.db` were not modified. The historical archive was not rebuilt or overwritten. D1 volume semantics were not relabeled.

## L. Git status

The tree remains dirty with the pre-existing Stage 1.11 through Stage 1.12 work plus the files in section D. `tests/decision.test.ts` is now a tracked modification. No commit, push, merge, or deploy was made.

## M. Next stage

Do not start Stage 2C and do not enable execution.

The next safe step is a separate user decision. A fresh read-only session can be considered only after the dedicated demo credential names and the two read-only flags are available to the process without being printed or written into the repository. A first order additionally needs an agreed signal or an explicit user direction, the missing trade inputs, a new quote inside 15 seconds, and a new 1,000 EUR New Order preview for that same moment. None of those authorize execution by themselves.

## Area classification at 2026-11-20T12:51Z

This table is the earlier pass. The 13:17Z table above is the current classification.

| Area | Result |
|---|---|
| Read-only DEMO connection | BLOCKED |
| Account verification | BLOCKED |
| Live market quotes | BLOCKED |
| Closed-candle integrity | PASS |
| Strategy validity | NO VALID SIGNAL |
| Risk calculations | PASS |
| Margin policy | ESTIMATED |
| Manual broker preview | REQUIRED |
| User trading inputs | MISSING |
| Authorization integrity | PASS |
| Database reliability | PASS |
| Emergency halt | FAIL-CLOSED |
| Execution isolation | PASS |
| Dashboard protection | PASS |
| Historical data integrity | PASS |
| Automated tests | PASS |
