# JForex read-only DEMO live candle bridge

Audit time: 2026-11-21T03:55Z.

Executive verdict: **BLOCKED**.

No bridge was implemented. No broker session was started. **BROKER VERIFICATION NOT PERFORMED.**

This is not signal validation and not trading readiness. Stage 2B remains **NOT READY**. The recorded snapshot in `LAST_READ_ONLY_DEMO_OBSERVATION` remains **NO VALID SIGNAL**.

## Why implementation stopped

Two independent gates failed. Either one is enough to stop.

### 1. DEMO credentials cannot be distinguished from an unlabeled account

Dedicated DEMO configuration is absent:

| Name | Process | User | Machine | `.env` |
|---|---|---|---|---|
| `JFOREX_DEMO_USERNAME` | Missing | Missing | Missing | Key absent |
| `JFOREX_DEMO_PASSWORD` | Missing | Missing | Missing | Key absent |
| `TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED` | Missing | Missing | Missing | Key absent |
| `TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED` | Missing | Missing | Missing | Key absent |
| `JFOREX_USERNAME` | Present | Present | Missing | Key absent |
| `JFOREX_PASSWORD` | Present | Present | Missing | Key absent |
| `JFOREX_LIVE_USERNAME` / `JFOREX_LIVE_PASSWORD` | Missing | Missing | Missing | Key absent |

No credential value was printed.

`DemoConfig.canAttemptLogin()` and `canAttemptLogin()` require all four dedicated DEMO keys, with both flags exactly `true`. They are not set, so the existing adapter will not log in.

`readOnlyLoginEnvironment` can copy the legacy `JFOREX_USERNAME` and `JFOREX_PASSWORD` into the dedicated DEMO names on a new object. It does not set the two confirmation flags, and those legacy names are not marked DEMO or LIVE. Using them for a connection would not be a DEMO-scoped login. The connection was not attempted.

### 2. A trusted candle cannot cross into TypeScript without weakening the current boundary

The installed API does not sign ticks or bars. The strongest honest claim after a future session would be process custody inside the connected JVM, not a Dukascopy cryptographic attestation.

`verifyCandleDataset` accepts only `historical_file`, `backtest`, `mock`, and `fixture`. It rejects `DUKASCOPY_LIVE`. The live-promotion returns were removed from `evaluateSignalReadiness`. `demoPlanningDiagnostics` passes `dataset: null`. Adapter JSON uses `sourceLabel = untrusted_adapter_label` and Node sets trusted provenance to null.

A private JVM brand dies at the JSON line. Accepting the reconstructed object in Node would treat a caller-built payload as live. That is the boundary the previous audits closed. This task forbids restoring the promotion branch and forbids weakening the verifier. No weaker substitute was added.

## JForex API feasibility

Inspected jar: `JForex-API-2.13.99.jar`, 986,533 bytes. POM pins API `2.13.99` and client `DDS2-jClient-JForex` `3.6.51`. `javap` was used. No client was started.

| API | Finding |
|---|---|
| `IClient.connect(String jnlp, String username, String password)` | The only authentication entry. The adapter calls it with `DemoConfig.DEMO_JNLP` (`http://platform.dukascopy.com/demo_3/jforex_3.jnlp`) and only after `canAttemptLogin()`. Not called. |
| `IEngine.Type` | Enum values confirmed: `LIVE`, `DEMO`, `TEST`. `IEngine.getType()` is the runtime account-environment check. |
| `AccountTypeGate` | Accepts only `DEMO`. `LIVE` returns `live_rejected`. Any other value returns `account_type_unverified`. The existing strategy stops before subscriptions when this gate fails. |
| `AccountIdentity.fromRaw` | SHA-256 of the raw account id. The raw id is not stored on the object. |
| `IHistory.getBar(..., int shift)` | Present. Shift `0` is the forming bar. Shift `1` is the last completed bar. |
| `IHistory.getPreviousBarStart` / `getBars` | Present. `ClosedBarFetch` already drops a bar whose close is still after `nowMs`. |
| `IHistory.getLastTick` | Present. Requires a connected history service. |
| `IStrategy.onTick` / `onBar` | Callbacks exist only after `startStrategy` on a connected client. `onBar` in the current strategy is empty. Completed bars are read from history, not from a signed callback. |
| `IEngine.submitOrder` | Present on the interface. The read-only strategy has no call to it. Not invoked. |

`IBar` has time and OHLCV only. It has no instrument, period, session id, or signature. Instrument and period are separate arguments. DEMO versus LIVE is a property of the connected engine, not of the bar.

## DEMO identity method, if a future session is authorized

The method already in the adapter, and not executed here:

1. Refuse to connect unless the four dedicated DEMO keys are present and both flags are `true`.
2. Connect only to `DemoConfig.DEMO_JNLP`.
3. On `onStart`, read `IEngine.getType().name()`.
4. If it is not `DEMO`, call `context.stop()`, disconnect, and emit `live_rejected` or `account_type_unverified`.
5. Fingerprint the account with `AccountIdentity.fromRaw`. Do not put the raw id on the wire.
6. Subscribe only after that gate. Read completed bid bars with the forming bar excluded.

That sequence can reject a LIVE engine after authentication. It cannot prove, before authentication, that the unlabeled legacy username is a DEMO account. That is why this run did not connect.

## Observation design that was not implemented

A safe model would keep the brand inside the connected JVM: DEMO engine type, account fingerprint, strategy process id, connection generation, instrument, period, completed-bar time, OHLCV, local receipt time, and a monotonic sequence. Forming shift `0` would be excluded. Disconnect or restart would drop the generation so old objects fail the in-process check. JSON would carry candle bytes and an untrusted label, not the brand.

That model was not coded. Wiring its JSON export into `evaluateSignalReadiness` as trusted live input would bypass `verifyCandleDataset`. Leaving the export untrusted means the TypeScript pipeline still has no genuine live dataset. Either outcome fails the objective of trusted consumption, so no partial bridge was added.

## Files changed

- `docs/phase-10/jforex-readonly-demo-live-candle-bridge.md` — this report.

No Java or TypeScript source was edited. `.env` was not edited. The dashboard was not restarted.

## Candle acquisition

Not implemented. Not executed. No tick was received. No completed candle was read from a broker.

## TypeScript trust boundary

Unchanged. `verifyCandleDataset` still rejects live classification. `openAdapterDatasetForReadiness` still does not parse candle strings. `evaluateSignalReadiness` still returns standby and does not promote. `demoPlanningDiagnostics` still passes `dataset: null`.

## Adversarial tests

Not added. No new runtime was introduced to test. Existing rejection behavior is the one recorded in `docs/phase-10/readiness-adapter-input-trust-boundary-audit.md` and `docs/phase-10/unreachable-live-promotion-branch-audit.md`.

## Broker verification

**BROKER VERIFICATION NOT PERFORMED.**

No `IClient.connect`, no `startStrategy`, no market subscription, no downloader, and no order API call.

## Validation

Focused Java tests, focused TypeScript tests, the full suite, `tsc`, the production build, and adapter compilation were **NOT PERFORMED**. There was no code change to validate. They were not described as passing.

## Protected hashes

- M1 ledger: `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler: `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session: `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`

`readiness-report.txt` still begins `ready=YES`. That is a dataset marker, not broker readiness.

Branch `main`. Pre-existing tracked edits were left in place. Nothing was committed or pushed.

## Safety

No order was submitted. No execution adapter was constructed. No authorization id was created. `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled` were not enabled. Emergency halt was not changed and remains `fail_closed` in the readiness result type. Live trading was not enabled.

## Remaining blocker and the next decision

Do not connect with `JFOREX_USERNAME` / `JFOREX_PASSWORD`.

The minimum next decision is a dedicated DEMO account, confirmed by the operator to be DEMO and not LIVE, stored only in `JFOREX_DEMO_USERNAME` and `JFOREX_DEMO_PASSWORD`, with `TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED=true` and `TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED=true`. Those values must not be pasted into chat.

A later read-only session can then be considered. Even after that session, Node must not treat the JSON candle export as trusted live input unless a separate review defines a trust model that does not weaken `verifyCandleDataset` and does not restore live promotion by accepting a caller-supplied label.
