# Phase 10 Stage 2A — guarded DEMO execution

No Dukascopy order was submitted. The read-only adapter is unchanged. Phase 9 still ends at shadow `WAIT` with `actionable: false`.

## Adapter

The running protocol still accepts only `start`, `status`, `account`, `instrument`, `subscribe`, `heartbeat`, and `stop`. An execution request returns `execution_not_available`.

`GuardedDemoExecution` is a separate gate. Its defaults are `executionAvailable = false`, `liveTradingEnabled = false`, and `manualDemoExecutionEnabled = false`. `executionReachable()` returns false, so a valid order stops at `execution_not_armed` and the sink is not called.

`JForexArmedSubmit` is the only class that names the JForex submit method. The read-only session, the protocol server, and the program entry do not construct it. The method it would call, after the gate, is the eight-argument form from API 2.13.99:

`submitOrder(label, instrument, command, amount, price, slippage, stopLossPrice, takeProfitPrice)`

The short overload is not used. Its documentation says a missing or negative slippage becomes 5 pips, and `NaN` means no slippage limit. Both are rejected. Slippage has to be a finite number of pips, zero or greater.

TypeScript does not receive `IEngine`. `runMockGuardedDemo` accepts only `broker: "mock"`. A `dukascopy` or `live` broker returns `real_broker_not_armed` and does not call the mock.

## DEMO-only gate

The accepted endpoint is `http://platform.dukascopy.com/demo_3/jforex_3.jnlp`. Any other endpoint is rejected. The account type must be the SDK value `DEMO`. `LIVE`, `TEST`, null, and any other value are rejected. `isGlobal()` must be false. The account state must be `OK`. The currency must be CHF. These checks run again on the request that would submit. There is no live fallback.

## Authorization

`issueFirstOrderAuthorization` stores one hash of the DEMO endpoint, EURUSD, direction, 1,000 units, 0.01 lots, API amount `0.001`, entry quote, stop, target, risk percent, CHF equity, USDCHF quote, spread, slippage, commission, margin preview, policy version, and expiry. The first-order profile rejects every other symbol and amount.

`runMockGuardedDemo` consumes that authorization in the same database transaction that writes the intent, and it does that before the mock result is applied. The same id, the same hash, and a changed stop all fail. An expired window fails. A repeated idempotency key returns the stored intent and does not call the mock again.

## Events and recovery

`CREATED` is not acceptance. `ORDER_SUBMIT_OK` maps to `ACKNOWLEDGED`. `ORDER_SUBMIT_REJECTED` and `ORDER_FILL_REJECTED` map to `REJECTED`. `ORDER_FILL_OK` maps to `FILLED`, or to `PARTIALLY_FILLED` when the filled units are below the request. `ORDER_CLOSE_OK` maps to `CLOSED`. Anything else requires reconciliation.

A timeout or a disconnect moves the intent to `SUBMISSION_UNKNOWN`, leaves the attempt count at one, and refuses another submission. Restart recovery does the same when no mock broker row exists. An open mock position blocks a new intent.

## Stop and target

API 2.13.99 can send the stop and target on that eight-argument call. A price of zero removes protection, so the gate rejects zero. The order object starts in `CREATED`. `getStopLossPrice()` stays at the old value until the server accepts the change, and the setter is documented as not applicable on a global account. This account previously reported `isGlobal()` false. That is not a test of server-side protection.

There is no client-side price watcher. If a future fill comes back without the attached prices, the order stays blocked. This stage did not demonstrate that acceptance.

## Margin and policy

The approved policy is unchanged: factor 2.0, 25% projected utilization, 2% risk, 2 lots, minimum 1,000 EUR, DEMO planning and testing only. An unknown holding period uses the weekend estimate. The estimate remains labeled estimated. A fresh New Order preview is required for the exact amount. The stored CHF preview figures are not that preview.

## Validation

`npm test` passed 41 files and 390 tests. `npx tsc --noEmit` and `npm run build` passed. The adapter passed 11 tests: 9 in `StageOneTest` and 2 in `StageTwoATest`, with no failures. The downloader compiled with its tests skipped. No real JForex connection was opened.

## Still required before a real order

- Direction, entry, stop, target, risk percent, spread, slippage, commission, and holding horizon chosen for that order.
- A fresh DEMO account read, fresh quotes, fresh equity, and a fresh New Order preview for 1,000 EUR.
- A one-time authorization for that exact set.
- A separate decision to arm `executionReachable()`.
- A demonstrated broker acceptance of the attached stop and target.
- Confirmation that a timeout was reconciled without a second submit.

Stage 2B is not ready.
