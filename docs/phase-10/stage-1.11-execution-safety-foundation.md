# Phase 10 Stage 1.11 — execution safety foundation

No Dukascopy order was submitted. The JForex adapter is still read-only. Phase 9 still ends at shadow `WAIT` with `actionable: false`.

## What was implemented

The canonical check remains `validateDemoPreflight`. It loads the approved pair only when a factor or limit is omitted: safety factor 2.0 and 25% projected utilization, scope `DEMO_PLANNING_AND_TESTING_ONLY`, approved on 2026-11-20. Any other supplied pair is `MARGIN_POLICY_NOT_APPROVED`. `policyApproved: true` does not set `orderAuthorized`.

`calculateDemoPositionPlan` still does not adopt the policy when its inputs are missing. If a caller supplies a different pair, that plan can no longer report `MARGIN_POLICY_PASS`. `executionReady` stays false. The decision engine does not call either function.

The mock lifecycle lives in `src/jforex/execution/`. It uses `data/tradexa-demo.db` only when that path is opened on purpose. Tests use temporary files. `data/tradexa.db` is rejected. The schema uses foreign keys, WAL on a file database, and unique intent, client-order, idempotency, label, and event keys. State changes and authorization consumption commit in one transaction.

Internal states are `DRAFT`, `VALIDATED`, `AUTHORIZATION_PENDING`, `AUTHORIZED`, `PERSISTED`, `SUBMISSION_PENDING`, `SUBMISSION_UNKNOWN`, `ACKNOWLEDGED`, `OPENED`, `PARTIALLY_FILLED`, `FILLED`, `REJECTED`, `CANCEL_PENDING`, `CANCELLED`, `CLOSE_PENDING`, `CLOSED`, and `RECONCILIATION_REQUIRED`. Invalid transitions are rejected. These names are Tradexa states, not JForex states.

A pending submission that has no mock broker row becomes `SUBMISSION_UNKNOWN` after restart. The attempt count stays at one. A second submit is refused. An unmatched mock position blocks a new intent.

The mock provider can simulate acceptance, rejection, acknowledgement, an open order, a partial fill, a full fill, a delayed response, a timeout, a duplicate event, a disconnect, cancellation, and a close. Every mock result is labeled `MOCK`, and `dukascopyExecution` is false.

A manual authorization is a hash of the account, symbol, direction, units, lots, API amount, entry quote, stop, target, risk percent, USDCHF quote, preview, policy version, slippage, commission, spread, and expiry. Changing one field changes the hash. The same hash cannot be granted twice. An authorization lasts no longer than the existing 15-second freshness window.

The dashboard has a read-only Demo planning page. It shows `SHADOW MODE`, `DEMO PLANNING`, `MOCK EXECUTION`, and `LIVE MODE NOT AVAILABLE`. It does not open the broker or the demo database, and it has no order button. `POST /api/order` is refused.

## What is mocked

Broker acknowledgement, fill price, partial fill, cancellation, and close are mock results. They are not Dukascopy executions. The fill price in a test is a supplied fixture, not a live trade.

## What is broker-verified

Earlier read-only checks established DEMO, CHF, `isGlobal()` false, equity CHF 10,000, used margin 0, leverage 100, and weekend leverage 50. The amount convention used here is the documented millions scale: 1,000 EUR is API `0.001`. `getTradeAmountIncrement()` is still unit `UNKNOWN`.

The user-supplied New Order figures, CHF 9/18, 92/185, and 923/1,846, remain reference observations. They are not constants and they are not a fresh preview.

## What stays estimated

Tradexa margin is `base units × EURUSD ask × USDCHF ask / leverage`. It is labeled estimated. It is not the broker's required margin. Projected utilization adds current used margin to 2.0 times the selected estimate and divides by equity. An unknown holding horizon uses the weekend estimate.

## Future adapter requirements

`src/jforex/execution/futureInterface.ts` records the later execution rules without calling the adapter. The short submit overload is rejected because its documented slippage is 5 pips. `NaN`, a missing value, and a negative value are rejected. A later submit has to pass an explicit non-negative slippage. `CREATED` is not acceptance. Acknowledgement is `ORDER_SUBMIT_OK`. A partial fill can still be API state `FILLED`. Recovery looks up the label, the open orders, and history, and it does not submit again.

The API can attach a stop and a target on a non-global account. This account reported `isGlobal()` false. That behavior has not been tested with an order, so broker-side protection is not treated as verified.

## Validation

`npm test` passed 40 files and 385 tests. `npx tsc --noEmit` and `npm run build` passed. The adapter suite passed 9 tests with 0 failures. The downloader compiled with its tests skipped. `git diff --check` exited 0. The protected hashes and `ready=YES` were unchanged. `.env` was not modified.
