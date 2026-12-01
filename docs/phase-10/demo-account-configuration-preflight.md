# DEMO account configuration preflight

Audit time: 2026-11-21T04:00Z.

Overall verdict: **PASS** for the configuration boundary.

This host is not configuration-ready. The four dedicated DEMO settings are absent, so `assessDemoConfiguration` reports `configurationReady: false`. That result is not broker readiness, not live-signal readiness, and not permission to trade. Stage 2B remains **NOT READY**. The recorded snapshot remains **NO VALID SIGNAL**.

## Existing configuration

Branch `main`. The working tree was already dirty. Pre-existing tracked dashboard and decision files were left untouched.

The read-only adapter already had one configuration gate:

- Node `canAttemptLogin` and Java `DemoConfig.canAttemptLogin` require `JFOREX_DEMO_USERNAME`, `JFOREX_DEMO_PASSWORD`, `TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED=true`, and `TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED=true`.
- `createJforexDemoClient` does not spawn the adapter until `start()` is called, and `start()` returns `authorization_disabled` or `credentials_missing` when the gate fails.
- The web server does not construct the client.
- Java `JforexReadOnlySession` reads only the dedicated DEMO names and connects only to `DemoConfig.DEMO_JNLP`, and only after that gate. It was not started.
- `.env.example` documents Telegram, AI, risk, and dashboard settings. It does not contain the DEMO names.

The gap was `readOnlyLoginEnvironment`. It copied `JFOREX_USERNAME` and `JFOREX_PASSWORD` into the dedicated DEMO names on a new object. Those legacy names are present in the process and user environments and are not marked DEMO or LIVE. The copy did not set the two flags, so `canAttemptLogin` stayed false, but the copy itself was an implicit fallback.

## Dedicated DEMO requirements

`assessDemoConfiguration` is ready only when all of these hold:

1. `JFOREX_DEMO_USERNAME` is a non-blank string.
2. `JFOREX_DEMO_PASSWORD` is a non-blank string.
3. `TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED` is exactly `true`.
4. `TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED` is exactly `true`.

`TRUE`, `True`, `1`, `yes`, `false`, a blank string, and surrounding spaces are not accepted. Missing and malformed values fail closed. The status names the missing variable. It does not include the value.

Current presence, with no values printed:

| Name | Process | User | Machine |
|---|---|---|---|
| `JFOREX_DEMO_USERNAME` | Missing | Missing | Missing |
| `JFOREX_DEMO_PASSWORD` | Missing | Missing | Missing |
| `TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED` | Missing | Missing | Missing |
| `TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED` | Missing | Missing | Missing |
| `JFOREX_USERNAME` | Present | Present | Missing |
| `JFOREX_PASSWORD` | Present | Present | Missing |
| `JFOREX_LIVE_USERNAME` | Missing | Missing | Missing |
| `JFOREX_LIVE_PASSWORD` | Missing | Missing | Missing |

`.env` was not modified. The dedicated keys were absent from it before this task.

## Credential fallback

`readOnlyLoginEnvironment` no longer copies legacy or LIVE names into the DEMO names. It deletes `JFOREX_USERNAME`, `JFOREX_PASSWORD`, `JFOREX_LIVE_USERNAME`, and `JFOREX_LIVE_PASSWORD` from the copy and leaves the parent unchanged. `childEnvironment` still copies only the dedicated DEMO names and the existing timeout settings. `canAttemptLogin` uses `assessDemoConfiguration`, so a legacy-only environment cannot start the adapter.

The historical downloader still reads `JFOREX_USERNAME` for its own historical path. That path was not started and was not changed.

Java `DemoConfig.fromEnv` already ignored the legacy names. No Java source was changed.

## Secret handling

The status object returns booleans, the literal `brokerVerified: false`, the literal `executionEnabled: false`, and missing variable names. Tests use fixture strings and assert those strings are absent from the JSON status. Credentials are not written to SQLite, HTTP, Telegram, or the dashboard by this change. Exceptions from the gate use codes such as `authorization_disabled` and `credentials_missing`. `.env` was not edited. User and machine environment variables were not edited. No credential file was created.

## Operator confirmation

`TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED=true` is an operator assertion. It is not proof that the broker account is DEMO. A future, separately approved connection must still read `IEngine.getType()` and accept only `DEMO` before any market data is kept. This task did not connect, so that check was not performed.

## Files changed

- `src/jforex/demoProtocol.ts`
- `tests/jforex-demo.test.ts`
- `tests/jforex-demo-configuration.test.ts`
- `docs/phase-10/demo-account-configuration-preflight.md`

No market-data acquisition code and no provenance verifier was changed. `demoPlanningDiagnostics` still passes `dataset: null`.

## Tests and build

Focused run: `tests/jforex-demo-configuration.test.ts` and `tests/jforex-demo.test.ts`. 2 files, 12 tests, passed.

The new file covers absent settings, missing username, missing or blank password, absent and false flags, malformed booleans, legacy and LIVE names, no fallback, secret strings absent from the status JSON, configuration-ready with `brokerVerified: false` and `executionEnabled: false`, and no process spawn on construction or on an unauthorized `start()`.

Full suite: 57 files, 514 tests, passed.

`npx tsc --noEmit` passed. `npm run build` passed.

Java compilation: **NOT PERFORMED**. No Java source changed.

Broker connection, downloader, subscription, and order tests: **NOT PERFORMED**.

## Protected hashes

- M1 ledger: `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler: `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session: `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`

## Safety

No broker connection occurred. `IClient.connect`, `startStrategy`, market subscription, and the downloader were not called. No order was submitted. `IEngine.submitOrder` was not called. No execution adapter was constructed and no authorization id was created. The four execution flags were not enabled. Emergency halt remains `fail_closed`. Historical data and the production databases were not modified. Nothing was committed or pushed.

## Remaining steps before a read-only DEMO session

The operator sets the four dedicated names locally, for example in Windows user environment variables. Do not paste the values into chat. Do not copy `JFOREX_USERNAME` or `JFOREX_PASSWORD` into the DEMO names. Set both flags to the exact string `true` only after the operator has confirmed that the dedicated account is a Dukascopy DEMO account.

After that, a separate task can consider one read-only connection. That task must still reject any engine type other than `DEMO`, must not submit an order, and must not treat the JSON candle export as trusted live input.
