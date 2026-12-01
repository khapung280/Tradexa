# Phase 10 Stage 1 — read-only JForex DEMO connection

This stage adds a separate Java process and a Node client that can talk to it. It does not submit, change, cancel, or close orders. It does not change Phase 9, the historical downloader, or the production database.

A real read-only login was run once, on 2026-11-20, from this adapter. It is separate from the mocked tests below. No credential was read from `.env` and none was written into source, logs, or command arguments.

Dedicated `JFOREX_DEMO_USERNAME` and `JFOREX_DEMO_PASSWORD` were missing from process, user, and machine scope. The existing `JFOREX_USERNAME` and `JFOREX_PASSWORD` were present in process and user scope, and missing from machine scope. For this one process they were mapped in memory to the dedicated DEMO names. `TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED` and `TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED` were set to `true` only in that process. All four were removed when the process finished. User and machine environment variables were not changed. No PIN variable was present. The three-argument `connect` succeeded, so a PIN was not required for this login.

## Real broker verification

| Check | Result |
| --- | --- |
| Real adapter login attempted | YES |
| Connection | PASS |
| Account type from `IEngine.getType()` | DEMO |
| `isGlobal()` | FALSE |
| Account snapshot | PASS |
| EURUSD real tick | PASS |
| Quote freshness | 1717 ms, inside the 15000 ms limit |
| Authentication limitation | None observed. PIN overload was not used. |
| Clean shutdown | PASS. The adapter process was gone after `stop`. |

The connected account currency was CHF. Equity status was `valid` and fresh. Previous end-of-day balance, used margin, and leverage were all present. End-of-day balance was labeled `previous_end_of_day` and was not treated as equity. Free margin was not invented. `orderAuthorized` was false. No account identifier was recorded.

One EURUSD tick arrived from `dukascopy_jforex_demo` at `2026-11-20T09:54:22.181Z`. Bid `1.09752`, ask `1.09756`, spread `0.4` pips. Bid and ask were positive, ask was above bid, and the timestamp was not in the future. This was a broker tick, not a historical, BiQuote, or backtest price.

The desktop JForex session was not logged out. The broker accepted this adapter session. No second login was attempted.

## Result

Mocked protocol, quote, account, and safety tests also pass. They do not prove the broker session above. Stage 2 was not started. `isGlobal()` is false, so a later protected-order stage is not blocked by the global-account rule. It still needs its own authorization.

## Adapter

Maven module: `services/dukascopy-demo-adapter/`

It uses the existing JForex API `2.13.99` and client `3.6.51`. Compiler target stays Java 8. The runtime on this machine is JDK `21.0.2` and Maven `3.10.0`. Nothing was upgraded.

The process entry point is `com.tradexa.jforexdemo.DemoAdapterMain`. It creates its own `ClientFactory.getDefaultInstance()`. It does not call into `services/dukascopy-downloader`.

`JforexReadOnlySession` is the only class that touches the SDK. It calls `connect` with the three-argument overload, `IEngine.getType()`, `IAccount` reads, and `setSubscribedInstruments(EURUSD)` after the type check. `onMessage` is empty. There is no `submitOrder`, `OrderCommand`, stop, target, or close-order call.

The only JNLP string in the module is:

`http://platform.dukascopy.com/demo_3/jforex_3.jnlp`

`IClient.connect` also has a PIN overload. This stage does not add a PIN variable. The 2026-11-20 read-only login completed with the three-argument `connect`. If a later login reports that a PIN is required, stop and add that requirement explicitly.

## Node bridge

- `src/jforex/demoProtocol.ts` — flags, quote checks, equity checks, child environment, redaction.
- `src/jforex/demoClient.ts` — `start`, `getStatus`, `getAccountSnapshot`, `subscribeQuotes`, `stop`.

The client spawns `java` with stdin, stdout, and stderr. It does not open a port. The child environment is an allowlist: Java process variables plus the two DEMO credential names, the two authorization flags, and the optional timeout settings. `AI_API_KEY`, `BOT_TOKEN`, and the historical downloader's `JFOREX_USERNAME` / `JFOREX_PASSWORD` are not copied.

Phase 9 does not call this client. The dashboard does not call it.

## Flags

Both must be the exact string `true`, supplied outside the repository. They were not added to `.env`.

- `TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED`
- `TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED`

Dedicated credentials, also outside the repository:

- `JFOREX_DEMO_USERNAME`
- `JFOREX_DEMO_PASSWORD`

If either flag or either credential is missing, `start` returns `authorization_disabled` or `credentials_missing` and does not call `connect`.

Optional timing values, with defaults 15000 ms, 10000 ms, and 30000 ms:

- `TRADEXA_JFOREX_QUOTE_MAX_AGE_MS`
- `TRADEXA_JFOREX_EQUITY_MAX_AGE_MS`
- `TRADEXA_JFOREX_CONNECT_TIMEOUT_MS`

## Account type

After connect, the adapter reads `IEngine.getType()`. Only `DEMO` continues. `LIVE`, `TEST`, null, and any other name are rejected, the strategy is stopped, and the client disconnects. There is no second endpoint. The JNLP string is not treated as proof of account type.

`IEngine.getRunMode()` is not used as an account-type check.

## Account fields

Read from the installed `IAccount` when a session is connected:

- `getAccountCurrency().getCurrencyCode()`
- `getBalance()` — reported as previous end-of-day balance, not equity
- `getEquity()` — current equity; `NaN` or infinity becomes missing, not zero
- `getUsedMargin()`
- `getLeverage()`
- `isGlobal()` — `true`, `false`, or unknown when the account object is missing

There is no `getFreeMargin()` in this API, and the adapter does not invent one. Every account message sets `orderAuthorized` to false. Equity older than the equity max age is `stale`. Zero and negative equity are reported as those states and are not fresh.

The 2026-11-20 session read `isGlobal()` as false. Broker-side stop-loss and take-profit are not blocked by the global-account rule on this account. Stage 3 is still not implemented.

## Quotes

EURUSD ticks use `ITick.getBid()`, `getAsk()`, and `getTime()` from `ITimedData`. A quote is fresh only when both prices are finite and positive, ask is greater than or equal to bid, the timestamp is positive, it is not more than two seconds in the future, and its age is within the quote max age. Anything else is an unavailable reason. Historical candles, BiQuote, and backtest prices are not substitutes.

The live tick recorded above is the broker verification. The unit tests still use scripted quotes and do not call the network.

## JSONL

One JSON object per line. Nested objects and arrays are rejected. Stdout is protocol only.

Requests: `start`, `status`, `account`, `subscribe`, `heartbeat`, `stop`. Each has `v`, `kind`, and `id`. `subscribe` also has `symbol`, which must be `EURUSD`.

`submitOrder`, `buy`, `sell`, `close`, `cancel`, `modify`, `openPosition`, and `closePosition` return `execution_not_available`.

Events use `eventId` and `name` of `status`, `quote`, `account`, or `heartbeat`. Duplicate event ids are ignored by the Node client. A request with no response before the timeout returns `timeout`. Process exit becomes `crashed`.

Retries are allowed only for `timeout`, `disconnect`, and `outage`, at most three attempts, with delays 1s, 2s, 4s, then capped at 8s. Authentication failure and any non-DEMO account type are not retried.

Stderr must not contain credentials. Log text is redacted if a known secret appears. Exception messages from the SDK are not written, because they can echo login text.

## Tests

These are mocked. They are not a Dukascopy login.

Java, `StageOneTest`: 7 tests, 0 failures. Covers DEMO accept, LIVE / TEST / unknown reject, disabled flags, missing credentials, quote defects, equity states, global true and false, JSONL rejection of order operations, authentication, timeout, disconnect classification, secret redaction, and a source scan for order methods and a live JNLP.

TypeScript, `tests/jforex-demo.test.ts`: 6 tests, included in the full Vitest run of 33 files and 313 tests. `npx tsc --noEmit` and `npm run build` passed.

`services/dukascopy-downloader` `mvn -DskipTests compile` passed. Its sources were not edited. Its JUnit suite was not run, because some of those tests write under the production output directory.

## What remains unverified

- Reconnect behavior against a dropped broker socket. The retry policy is unit-tested. The live loop was not.
- The account's minimum trade size. This read-only run did not call an order or instrument-trading method.
- Behavior after an order, including equity staleness of about five seconds. No order was sent.

Stage 2 needs a separate authorization. This document does not authorize an order.
