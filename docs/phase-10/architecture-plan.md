# Phase 10 architecture plan — Dukascopy JForex DEMO

Status: Stage 0 plan. Stage 1 has a separate read-only adapter, documented in `docs/phase-10/stage-1-read-only-connection.md`. On 2026-11-20 that adapter logged in once, read account type `DEMO`, read `isGlobal()` as false, and received one fresh EURUSD tick. No order method was added.

Phase 9 stays shadow-only. Phase 10, if later authorized, is a separate DEMO operating mode. Live trading is not part of this design.

## Executive summary

Tradexa can use the JForex SDK already pinned by the historical downloader to talk to a Dukascopy DEMO account, but that work must be a new Java process and a new TypeScript authorization path. The historical downloader, the Phase 9 decision engine, and the current SQLite schema stay as they are.

The installed API can connect, report `IEngine.Type`, subscribe to instruments, read account fields, and submit orders. Those capabilities were read from JForex API 2.13.99 sources and the official Dukascopy wiki. They were not exercised against an account in this task.

The audit verdict is **partial** for order execution. The read-only DEMO connection has since been verified. Order submission is not authorized. The 2026-11-20 snapshot reported `IAccount.isGlobal()` as false, so broker-side stop-loss and take-profit are not blocked by the global-account rule. They are still not implemented.

## What was verified

Verified from the repository, the local JDK, Maven, `E:\Jforex SDK`, and the Maven-cached `JForex-API-2.13.99-sources.jar`:

- JDK `21.0.2`. Maven `3.10.0`.
- Downloader `pom.xml` pins `JForex-API` `2.13.99` and `DDS2-jClient-JForex` `3.6.51`.
- `E:\Jforex SDK\pom.xml` is `JForex-3-SDK` `3.6.51` and uses the same two versions. Compiler source and target in both projects are Java 8. The runtime is JDK 21. Nothing was upgraded.
- The downloader connects with `ClientFactory.getDefaultInstance()` and `IClient.connect`. The JNLP string in that code is `http://platform.dukascopy.com/demo_3/jforex_3.jnlp`. Credential variable names are `JFOREX_USERNAME` and `JFOREX_PASSWORD`. Their values were not read.
- `ClientFactory.getDefaultInstance()` returns one process-wide `IClient`.
- `IEngine.Type` is `LIVE`, `DEMO`, or `TEST`. `IEngine.getType()` is the account-type method. `IEngine.RunMode` is `REMOTE` or `LOCAL` and is not an account type.
- `IAccount` exposes currency, equity, base equity, balance, leverage, use of leverage, credit line, margin-cut level, weekend leverage, `isGlobal()`, account id, account state, and used margin.
- `IOrder.State` in this API is `CREATED`, `OPENED`, `FILLED`, `CLOSED`, `CANCELED`. The wiki text says "CANCELLED"; the installed enum constant is `CANCELED`.
- Order amount on `IEngine.submitOrder` is in millions of the base currency. The wiki states that `0.001` is 1,000 EUR on EURUSD and that `0.1` is 100,000 EUR. The minimum increment documented there is one unit.
- The short market-order submit method uses a default slippage of 5 pips. The API comment says a negative slippage also means 5 pips, `NaN` means no slippage limit, and any other value is in pips (`1`, not `0.0001`).
- Stop-loss and take-profit prices must be divisible by 0.1 pip or the order is rejected. The wiki states that global accounts have no stop-loss or take-profit orders. `IEngine.closeOrders` is documented as not applicable to global accounts. `IOrder.getCreationTime()` is documented as always `0` on global accounts.
- `IAccount.getEquity()`, `getUseOfLeverage()`, and `getCreditLine()` are documented as informational and can be wrong for about five seconds after an order change. `getBalance()` is the previous end-of-day balance, not live equity.
- Partial fills are represented by `FILLED` when `getRequestedAmount()` and `getAmount()` differ.
- Close reasons include `ORDER_CLOSED_BY_SL` and `ORDER_CLOSED_BY_TP` on `ORDER_CLOSE_OK`.
- Closed orders can be read with `IHistory.getOrdersHistory` and `getHistoricalOrderById`. The wiki says cancelled orders are not in order history.
- The dashboard binds to `127.0.0.1` only. Decision and risk routes reject callers that do not present `DASHBOARD_TOKEN`.

Verified from Tradexa source, and left unchanged:

- `src/decision/run.ts` hardcodes `riskPassed: false`, `finalClassification: "WAIT"`, and `actionable: false`.
- `buildGates` hardcodes the `operating_mode` gate to failed. Its detail says shadow mode does not send an order.
- Phase 4 `calculateRisk` rejects a balance that is not a positive finite number. It does not treat a missing balance as zero. It sizes in standard lots. `STANDARD_LOT_UNITS` is `100_000`.
- The daily-loss kill switch records user-reported chat losses. It is not broker profit and loss.
- Phase 8 assumptions say candles are Dukascopy bid prices plus a constant spread model. They are not broker fills.
- SQLite uses WAL and a 5 second busy timeout. Existing tables are messages, usage, daily loss, and shadow decisions. There is no order table.

Verified later by the one read-only Stage 1 login, not by this planning task:

- SDK 3.6.51 completed a DEMO handshake on `http://platform.dukascopy.com/demo_3/jforex_3.jnlp`. The three-argument `connect` succeeded. A PIN was not required for that login.
- `IEngine.getType()` returned `DEMO`. `IAccount.isGlobal()` returned false. Account currency was CHF. Equity was valid and fresh. Previous end-of-day balance, used margin, and leverage were present.
- One EURUSD broker tick was fresh: bid `1.09752`, ask `1.09756`, age 1717 ms, at `2026-11-20T09:54:22.181Z`.

Still not verified:

- Fill behavior. No order method was called. The subscribed EURUSD minimum, increment, and pip scales were read on 2026-11-20 and are recorded in `docs/phase-10/stage-1-5-instrument-risk.md`.
- Reconnect after a dropped broker socket.

## Existing architecture

| Area | Where it lives | Phase 10 use |
| --- | --- | --- |
| Risk math and lot caps | `src/risk/calculate.ts`, `src/risk/limits.ts`, `src/risk/pairs.ts` | Reuse the pure calculation only when a new demo gate supplies verified equity, currency, and stop distance. Do not point it at user-typed balance for an order. |
| Kill switch | `src/risk/kill.ts`, `daily_loss_days` | Keep as an extra user-reported block. Do not use it as broker daily loss. |
| Sessions and timeframes | `src/market/sessions.ts`, `timeframes.ts`, `context.ts` | Context only. Not a quote and not a trading calendar from the broker. |
| Historical candles | `src/market/nativeCandles.ts`, Dukascopy CSV output | Research and dashboard history. Not an execution price. |
| Technical engine | `src/analysis/` | Research evidence. Not an order. |
| Backtest | `src/backtest/` | Historical simulation. Its spread, slippage, and lot model must not be copied onto a live demo ticket. |
| Shadow decision | `src/decision/` | Remains shadow. It may display research beside a demo screen. It must not gain an order path. |
| Live research quote | `src/market/biquote.ts`, `liveQuote.ts` | Comparison only. `LIVE_QUOTE_PROVIDER` stays opt-in and is not an execution feed. |
| Dashboard | `src/web/` (`src/dashboard/` does not exist) | Add a separate demo area later. Do not loosen the token checks. |
| Persistence | `src/db/store.ts` | Do not add order tables to the shadow schema in this phase of planning. A later stage should use a separate demo database file. |
| History download | `services/dukascopy-downloader/` | Keep for historical CSV acquisition. Do not add order methods to it. |
| Tests | Vitest under `tests/`, JUnit under the downloader | Future amount-conversion tests belong with the new adapter. Existing production-data JUnit tests must not be run as part of adapter work if they write under `output/`. |

The Phase 9 risk gate cannot be switched on. It fails closed because equity and broker exposure are not verified, and `operating_mode` fails even when every other gate would pass. Phase 10 needs its own authorization object. Gemini remains a research assessment. A model classification is not permission to submit.

## Recommended architecture

### TypeScript core

Node remains the place that decides whether a demo action is allowed. It owns analysis, the research catalog, risk arithmetic, the audit database, the dashboard, and process supervision.

A future demo request is a new command, not a change to `runDecision`. The shadow record can be stored beside it as research context. The demo command must ignore `research.classification` and `recommendedClassification` as authority.

### Java adapter

Add a future Maven module, separate from `dukascopy-downloader`, depending on the same `JForex-API` `2.13.99` and `DDS2-jClient-JForex` `3.6.51` versions. Do not change the downloader POM to make that happen.

The process owns one `IClient`. It connects, checks account type, subscribes to `Instrument.EURUSD`, forwards ticks and account updates, and only later submits an order when Node sends an authorized command. It is not a strategy that chooses trades in `onTick`. `IStrategy` is still required by the SDK because ticks, account updates, and order messages arrive there. The strategy body must be a command executor.

`ClientFactory` is a singleton, and the downloader already documents that `disconnect()` does not stop the non-daemon client thread. The adapter and the downloader must not run in the same JVM. They may run at different times. They must not share a client instance.

### Node-to-Java transport

Use a child process and JSON Lines on stdin and stdout. That is the safest fit for this Node app:

- No new TCP or HTTP port. The dashboard is already loopback-only; a broker port would add an attack surface for no benefit.
- stdout is the protocol stream only. Logs go to stderr so a log line cannot be parsed as an order result.
- Every request has an id. Every event has an id. Replies quote the request id.
- Node starts the process, sends a heartbeat, and treats a missed heartbeat, a non-zero exit, or a schema violation as disconnected.
- The Java process rejects any message that asks for a JNLP other than the demo allowlist, or any message that contains an account password on the protocol. Credentials stay in the adapter environment, using the existing names `JFOREX_USERNAME` and `JFOREX_PASSWORD`. The optional `IClient.connect` PIN overload is not wired today. If Stage 1 finds that this account requires a PIN, that is a new explicit variable, not a silent fallback.
- A request timeout is a local failure. It is not a reason to send the order again.

### Broker authority

Dukascopy DEMO is the source of balance, equity, margin, positions, fill price, order state, commission, and closed result. Tradexa stores what the broker reported. A sent request is not a fill. A timeout is not a rejection. A Phase 8 backtest price is not a fill.

## DEMO-only controls

All of these must pass before any future submit method can be called. Failure of any one rejects the request. There is no path that retries on a live server.

1. Operating mode is the new explicit value `DEMO`. Shadow remains the default. The Phase 9 constant `OPERATING_MODE = "shadow"` stays.
2. A second flag, demo execution, is off unless a future stage turns it on. Read-only Stage 1 does not expose submit at all.
3. The only allowed JNLP is `http://platform.dukascopy.com/demo_3/jforex_3.jnlp`. A live URL is not configured and must be rejected if it appears in a message or environment override.
4. After connect, `IEngine.getType()` must be `DEMO`. `LIVE`, `TEST`, or an unreadable type rejects every order request and prevents submit from being registered.
5. `IEngine.getRunMode()` is recorded, but it does not prove the account is demo.
6. A demo risk authorization record must exist and must be `ALLOW` for that exact intent id.
7. Equity must be a positive finite number from `IAccount`, fresh enough for the gate, and exposure must come from `getOrders()`, not from a local guess.
8. The order price check uses the latest Dukascopy `ITick` bid and ask for EURUSD, with a maximum age. A BiQuote price cannot satisfy this gate.
9. The instrument must be `EURUSD` until a later phase says otherwise.
10. Size must pass the lot cap and the API minimum and increment checks below.
11. Stop and take-profit prices must be present, on the correct side of the market, and divisible by 0.1 pip. If `isGlobal()` is true, this gate fails closed for any stage that requires broker-side protection.
12. The intent id and the broker label must not already exist on an open order or in the local intent table.
13. Emergency halt must be clear. A halt rejects new entries even if the other gates would pass.

Live execution is not implemented. There is no setting that promotes DEMO to LIVE.

## Account and risk

Stage 1 should snapshot these `IAccount` fields: currency, equity, base equity, balance, leverage, use of leverage, credit line, used margin, margin-cut level, weekend leverage, account state, `isGlobal()`, account id, and connected flag. Open exposure is `IEngine.getOrders()` for EURUSD, split by `CREATED`, `OPENED`, and `FILLED`.

There is no `getFreeMargin()` in this `IAccount`. Do not invent one. The dashboard can show equity and used margin as reported. Any free-margin figure is unverified until Stage 1 compares it with the JForex platform.

`getBalance()` is the previous end-of-day balance. Do not pass it to `calculateRisk` as if it were tradable equity. `getEquity()` can lag about five seconds after a fill. A demo gate must refuse to size from an account snapshot marked stale, and it must refuse when equity is missing. Missing equity is not zero risk. `calculateRisk` already returns `invalid_balance` for a non-positive balance; the new gate must never substitute `0` to get past that.

Reusable without changing code:

- `calculateRisk` and `findPair("EURUSD")`, called with verified equity, verified account currency, a positive stop in pips, and the existing max-percent and max-lot limits.
- The user-reported kill switch as an additional deny, not as the broker loss cap.

Needs a new demo gate, not a change to Phase 4:

- Maximum open positions and total exposure from broker orders.
- Daily loss and drawdown from broker closed-trade P/L and equity snapshots, not from `daily_loss_entries`.
- Margin room from reported used margin and account state. `MARGIN_CALL`, `MARGIN_CLOSING`, `DISABLED`, and `BLOCKED` deny new entries. `OK_NO_MARGIN_CALL` does not by itself allow an entry.
- Spread and quote age from the broker tick.
- Emergency halt.

Phase 8 lot sizing and its constant-spread slippage stay inside the backtester.

## Amount conversion

Tradexa lots are standard lots of 100,000 base units. The JForex amount is millions of base units.

For EURUSD:

| Tradexa lots | Base units | JForex amount |
| ---: | ---: | ---: |
| 1 | 100,000 | 0.1 |
| 0.1 | 10,000 | 0.01 |
| 0.01 | 1,000 | 0.001 |

`jforexAmount = lots * 100_000 / 1_000_000`, which is `lots * 0.1` for this pair. The reverse is `lots = jforexAmount * 10`.

The wiki minimum for EURUSD is 1,000 units, so `0.001` in the API and `0.01` standard lots. A 1-unit increment is `0.000001` in the API. Floating-point multiplication must not be the only check. Future tests should convert through integer units:

- 1 lot becomes exactly `0.1`, not `0.10000000000001` sent as a larger amount.
- 0.01 lot becomes exactly `0.001`.
- 0.001 lot is below the documented minimum and must be rejected before submit.
- A value 10 times or 100 times the intended amount must fail a fixture that compares lots, units, and API amount in one assertion.

On 2026-11-20 the subscribed DEMO EURUSD instrument returned the same trade amounts as these SDK defaults: minimum 1000 contracts, increment 1, amount per contract 1, maximum 500,000,000. `getMinTradeAmount` is documented as contracts. With amount per contract equal to 1, that minimum is 1,000 EUR, 0.01 standard lots, and API amount 0.001. `JFUtils.convertPipToCurrency` returned the one-unit pip price in CHF, not the standard-lot pip value. Multiplying it by 100,000 matches Phase 4 when the USD-to-CHF rate is supplied. A later read found no API method for the required margin of a proposed order. This account's over-weekend leverage was 50, not the Javadoc's usual 30. The details are in `docs/phase-10/stage-1.6-margin-currency-risk-audit.md`. Stage 1.7 adds a separate estimated margin for a proposed EURUSD amount. That estimate is not broker-confirmed required margin. See `docs/phase-10/stage-1.7-position-sizing-margin-safety.md`. Stage 1.8 checked the amount-unit documentation and one later read-only quote. The increment getter's unit is still unknown, and the estimate is still not a New Order confirmation. See `docs/phase-10/stage-1.8-margin-reconciliation.md`. Stage 1.9 adds a read-only preflight. It can accept the documented one-euro order grid, and it still cannot authorize an order. See `docs/phase-10/stage-1.9-pretrade-safety-gate.md`. The demo risk policy approved on 2026-11-20 is a planning limit only. See `docs/phase-10/demo-risk-policy.md`. Stage 1.10 finds the first manual DEMO order not ready. See `docs/phase-10/stage-1.10-readiness-audit.md`. Stage 1.11 adds a separate demo database and a mock order lifecycle. It does not add a broker submit method, and it does not start Stage 2. See `docs/phase-10/stage-1.11-execution-safety-foundation.md` and `docs/phase-10/stage-2-manual-demo-readiness.md`. Stage 2A adds a guarded DEMO execution class that stays unreachable, and it still does not send an order. See `docs/phase-10/stage-2a-guarded-demo-execution.md`. Stage 2B is a read-only preflight and finds the first manual order not ready. See `docs/phase-10/stage-2b-first-demo-preflight.md`. Stage 1.12 adds read-only JForex H1 and H4 candles and binds the holding horizon into the authorization hash. It still does not send an order. See `docs/phase-10/stage-1.12-live-candle-and-authorization-integrity.md`.

## Slippage

Do not call `submitOrder(label, instrument, command, amount)`. That overload, and a negative slippage, apply 5 pips by default.

A future submit must call the overload that takes price and slippage. Use price `0` only when the intent is "latest market price" as the wiki describes, and pass an explicit pip slippage from configuration. `NaN` means no slippage limit in this API and must be rejected by Tradexa. The configured value is in pips, not in price.

Phase 8's price slippage model is a backtest assumption. It is not this parameter.

## Stop loss and take profit

On a non-global account, the API can attach both prices in `submitOrder` or set them later with `setStopLossPrice` and `setTakeProfitPrice`. Zero removes the condition. Prices must be divisible by 0.1 pip. Fills and closes arrive as `IMessage`, including `ORDER_CLOSED_BY_SL` and `ORDER_CLOSED_BY_TP`.

On a global account, the official stop-loss page says there are no stop-loss or take-profit orders. The documented alternative is a strategy that watches price and sends an opposite market order. That is client-side protection. It dies when the process dies. This plan does not accept that as a substitute.

`IAccount.isGlobal()` is the check. If it is true, Stage 3 is blocked for broker-side protection. If it cannot be read, Stage 3 is blocked. Stage 1 may still be read-only.

## Order lifecycle

States below are the installed enum, not the wiki spelling.

1. Node writes an intent row in the demo database with state `INTENDED`, including lots, integer units, API amount, symbol, side, stop, target, slippage pips, and a label. The label may contain only letters, digits, and `_`, at most 256 characters, and must be unique among the account's current orders. A UUID with hyphens is not a legal label.
2. The demo gate writes an authorization row. Anything other than `ALLOW` stops the flow.
3. The intent moves to `SUBMITTING` in the same database transaction that is committed before the Java process is told to submit.
4. Java calls the explicit-slippage `submitOrder`. The returned object starts in `CREATED`. That is not acceptance.
5. `ORDER_SUBMIT_OK` records broker acknowledgement and `IOrder.getId()`. `ORDER_SUBMIT_REJECTED` records rejection and stops.
6. `OPENED` is recorded for conditional orders, and may appear briefly for a market order.
7. `ORDER_FILL_OK` with `ORDER_FULLY_FILLED` records the fill. The fill price is `getOpenPrice()` after the fill, not the request. The wiki notes that the order price is 0 until filled.
8. A `FILLED` order whose amount is below the requested amount is `PARTIALLY_FILLED` in Tradexa's record even though the API state is still `FILLED`.
9. `ORDER_FILL_REJECTED`, `ORDER_CLOSE_REJECTED`, and `ORDER_CHANGED_REJECTED` are stored and do not cause a retry.
10. Cancel applies to `CREATED` or `OPENED` orders that are not filled. Close applies to `FILLED`. `CLOSED` and `CANCELED` are terminal. Cancelled orders are not expected in `IHistory` order history.
11. Stop-loss and take-profit execution are `ORDER_CLOSE_OK` plus the matching reason. They are broker events, not local assumptions.
12. If the process dies after `SUBMITTING` and before `ORDER_SUBMIT_OK`, restart must call `getOrder(label)`, `getOrders()`, and history. It must not submit that label again. If the broker has the order, adopt its id and state. If the broker does not, mark the intent `UNKNOWN` and block new automated entries until a person resolves it.

Idempotency is the intent id plus the label plus, once known, `getId()`. A second request with the same intent id returns the stored result.

## Reconciliation and database

Do not change `data/tradexa.db` or `src/db/store.ts` for this work. The proposed store is a new file, `data/tradexa-demo.db`, created only when implementation is authorized. It should use the same WAL and busy-timeout pattern.

Proposed tables, all additive and unused until a later stage:

- `demo_account` — last verified type, `isGlobal`, account id, currency, leverage. No passwords.
- `account_snapshots` — append-only equity, balance, used margin, account state, and the time the adapter observed them.
- `order_intents` — the durable intent, label, amounts, prices, slippage, and authorization id.
- `broker_orders` — broker id, label, API state, requested amount, filled amount, open price.
- `execution_events` — append-only `IMessage` type, reasons, and raw state. No updates in place.
- `position_snapshots` — broker open orders at a point in time.
- `closed_trades` — history rows once `CLOSED`, including commission and account-currency P/L from the order object.
- `risk_decisions` — allow or deny, with the equity snapshot id used.
- `reconciliations` — match or mismatch between local rows and `getOrders` / history.
- `connection_events` — connect, disconnect, type check, subscribe.

On each connect, and on a timer, the adapter lists broker orders and compares them with local rows. An order or position on the account that has no intent, including one placed by hand in the JForex platform, is unmatched. Unmatched exposure blocks new automated entries until reconciliation records a human decision. Tradexa must not adopt a manual order as its own strategy entry.

## Emergency stop

These are three different actions.

- Halt new entries. Local flag. No broker call. This is the default after a crash, a disconnect, a failed type check, or an unknown submit.
- Cancel pending demo orders. Explicit request. Only `CREATED` and `OPENED` orders that this system submitted. It does not close filled positions and it does not remove a stop that is attached to a filled order.
- Close open demo positions. A separate request with an explicit confirmation phrase. It is never implied by halt or by disconnect.

On disconnect, leave broker-side stops and targets in place. Do not flatten the account automatically. Do not resubmit. Reconnect is allowed only to the demo JNLP, and it must run reconciliation before any new entry.

## Dashboard

Add a Demo section later. Do not relabel the shadow terminal as demo.

Show connection, verified `DEMO` or not, equity, balance, used margin, open positions, pending orders, closed trades, execution history, broker spread, configured slippage, risk decision, daily broker P/L, and drawdown from equity snapshots. Controls are enable or disable new demo entries, and the three emergency actions as separate controls. Close-all requires a second confirmation.

The header must show one of: `SHADOW MODE`, `DEMO MODE`, or `LIVE MODE NOT AVAILABLE`. No live control is drawn, and the API must reject a live or order request even if a client sends it. Hiding a button is not the control. The existing loopback and `DASHBOARD_TOKEN` checks stay in front of demo routes.

## Staged roadmap

Stage 0 is this document. No code.

Stage 1 is the read-only adapter in `services/dukascopy-demo-adapter` and `src/jforex/`. It connects only when both external flags and `JFOREX_DEMO_USERNAME` / `JFOREX_DEMO_PASSWORD` are set outside the repository. The mocked tests pass. A real Dukascopy login on 2026-11-20 returned `DEMO`, `isGlobal()` false, and one fresh EURUSD tick. The protocol has no submit method.

Stage 2 is one manual EURUSD demo order after Stage 1 and another explicit authorization. Smallest permitted size, explicit slippage, label and amount checked by the conversion tests, one acknowledgement, then reconciliation. No loop.

Stage 3 adds broker-side stop and target, partial fills, close, reject handling, and restart reconciliation. If the account is global, this stage stops.

Stage 4 adds the demo risk gate: verified equity, exposure, daily loss from broker results, margin state, and emergency halt.

Stage 5 adds the demo dashboard. The server enforces every control.

Stage 6 may let a strategy candidate request a demo order only after the earlier stages pass and the user authorizes automation. The Phase 9 engine still cannot send that order. Gemini still cannot authorize it.

Stage 7 is soak and failure testing: disconnect, duplicate intent id, broker reject, database restart, market closed, stale tick, and emergency halt. No automatic resubmit.

## Risks and blockers

- This account reported `isGlobal()` false on 2026-11-20. A global account would still block broker-side stop-loss and take-profit. Stage 3 is not implemented.
- Equity and leverage-use figures can be stale for about five seconds. Sizing immediately after a fill without a fresh snapshot is unsafe.
- End-of-day balance is not equity.
- The 5-pip default is an implicit execution rule. Using the short submit method would hide it.
- Lot-to-million conversion can be wrong by 10x or 100x if someone passes lots where the API expects millions, or price pips where the API expects a pip count.
- `ClientFactory` is a singleton. Putting the adapter inside the downloader process can cross history downloads and orders.
- A submit timeout plus an automatic retry can double-fill.
- Manual platform orders will not match local intents and must halt automation.
- The read-only handshake is now proven for SDK 3.6.51. Order, fill, and reconnect behavior are not.

## External requirements

A Dukascopy DEMO account is required before Stage 1. Credentials stay in the environment under the names already used by the downloader. This plan does not ask for their values. If that account uses a PIN, Stage 1 must stop and add that requirement explicitly.

The Stage 1 snapshot reported `isGlobal()` false. A protected order stage still needs its own authorization.

No dependency upgrade is required for the plan. The adapter, when authorized, should reuse `2.13.99` and `3.6.51`.

## References

- JForex SDK: https://www.dukascopy.com/wiki/en/development/get-started-api/use-jforex-sdk/
- SDK client: https://www.dukascopy.com/wiki/en/development/get-started-api/use-jforex-sdk/sdk-client/
- Account type and run mode: https://www.dukascopy.com/wiki/en/development/strategy-api/account/account-type-login-run-mode/
- Order amounts: https://www.dukascopy.com/wiki/en/development/strategy-api/orders-and-positions/order-amounts
- Order state: https://www.dukascopy.com/wiki/en/development/strategy-api/orders-and-positions/order-state
- Market orders: https://www.dukascopy.com/wiki/en/development/strategy-api/orders-and-positions/market-order
- Stop loss: https://www.dukascopy.com/wiki/en/development/strategy-api/orders-and-positions/stop-loss
- Take profit: https://www.dukascopy.com/wiki/en/development/strategy-api/orders-and-positions/take-profit
- Installed sources: `JForex-API-2.13.99-sources.jar`, interfaces `IClient`, `IEngine`, `IAccount`, `IOrder`, `IMessage`, `IHistory`, `IStrategy`, `ISystemListener`, and `ClientFactory`.
