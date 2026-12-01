# Phase 10 — Runtime safety verification harness

Verification time: 2026-11-20T15:54Z.

Overall verdict: **PARTIAL PASS**.

The seven gates were exercised through the existing production validators with deterministic fixtures. That is production-function verification. It is not running-dashboard verification and it is not broker verification. Stage 2B broker readiness remains **NOT READY**.

## Evidence levels

| Level | Result |
|---|---|
| Production-function tests | The seven gate checks below passed on fixtures |
| Running dashboard | Not used to observe these gates. Its public API was not expanded |
| Broker | No session was opened. No gate is broker-verified |

A fixture labelled `DUKASCOPY_LIVE` is an input to the provenance gate. It is not a claim that a live signal occurred.

## Functions exercised

- `evaluateSignalReadiness` for provenance, book session, book age, risk, size, utilization, and a broker-margin claim.
- `calculateRisk` for the 2% cap and the resulting lot cap.
- `convertLots` and `convertBaseUnits` for the 2-lot boundary.
- `evaluateMarginPolicy`, `applyDemoRiskPolicy`, and `estimateEurusdMargin` for the 2.0× factor, the 25% cap, and weekend margin.
- `assessRequiredMargin`, `documentedUseOfLeveragePercent`, `assessManualPreview`, `assessBrokerQuote`, and `evaluateQuote`.
- `handleDashboardRequest` for a forged planning post.
- `DemoExecutionStore.recordReadOnlyNote` on a temporary database.
- `ProtocolServer.start` and `stop` with fake sessions only.

## Seven gates

| Gate | Result | What passed | What was rejected |
|---|---|---|---|
| 1. Live provenance | PASS as a fixture gate | A closed-candle fixture with provenance `DUKASCOPY_LIVE` reaches `SIGNAL_CANDIDATE` and stays unauthorized | Historical, mock, backtest, and missing provenance. `POST /api/demo-planning` returns 405 |
| 2. Book identity and 15 seconds | PASS | A matching fixture book at 14,999 ms and at exactly 15,000 ms can pass this gate | A missing book, another session, 15,001 ms, and a future book timestamp. The book gate has no clock-skew allowance |
| 3. Risk cap 2% | PASS | `calculateRisk` accepts 2%. The readiness gate accepts 2 | 2.01, 2.0000001, zero, NaN, and infinity. The cap is not divided by 100 |
| 4. Size cap 2 lots | PASS | 2 lots converts to 200,000 base units. The readiness gate accepts 2 | 200,001 base units is above 2 lots and is rejected. Zero, negative, NaN, and infinity are rejected |
| 5. Utilization cap 25% | PASS | Exactly 25% passes. The projected used margin equals used margin plus 2.0 × the selected estimate, once | 25.0000001 fails. Weekend margin is not replaced by the normal estimate. Missing or invalid equity and margin fail |
| 6. Margin provenance and quotes | PASS for rejection. Broker-confirmed margin is BLOCKED | Estimates stay `brokerVerified: false`. Required margin stays `unknown`. Ask must be above bid. A different fixture fingerprint fails preview matching | A broker-confirmed required-margin value is not available from the API, so no positive broker-margin case exists |
| 7. Duplicate session | PASS on fake sessions | A second start while the first is pending returns `session_in_progress`. After connect it returns `already_connected`. Failure, rejection, timeout, and stop release the slot. Stop is idempotent. Peak in-flight count is 1 | No real JForex client was constructed |

## Cross-gate composition

A fixture that satisfies the supplied planning inputs reaches `READINESS_REVIEW_REQUIRED` only. `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled` stay false. The halt in the result stays `fail_closed`.

An expired quote and a different book session block together. Risk, size, utilization, and a broker-margin claim block together when the quote and book fixtures are otherwise valid. A usable preview fixture does not bypass a 9% risk input. The temporary store rejects a halt clear, holds no authorization, and holds no order or position.

## Production change

`ProtocolServer` kept a non-connected attempt in the session slot, and a late status from that attempt could still change the connection. A finished attempt that is not connected is now closed and cleared. Callbacks from an older attempt are ignored. `stop` advances the same generation. This does not add an order path and does not construct `JForexArmedSubmit`.

## Verification

- `npm test`: 48 files, 422 tests, passed.
- `tsc --noEmit` and `npm run build`: passed.
- Adapter `mvn -q test`: 18 tests, 0 failures, including `SessionGateTest` with 2 tests.
- `git diff --check`: exit 0, with the existing CRLF warnings only.
- Protected hashes unchanged: M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`, M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`, native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`, `ready=YES`.

## Files

- `tests/jforex-runtime-safety-harness.test.ts` calls the production validators.
- `services/dukascopy-demo-adapter/src/test/java/com/tradexa/jforexdemo/SessionGateTest.java` drives fake sessions.
- `ProtocolServer.java` releases a non-connected attempt and ignores stale callbacks.
- This report.

The dashboard public API was not changed. No broker session, order, authorization, or position was created. No execution flag was enabled. Nothing was committed, pushed, merged, or deployed.
