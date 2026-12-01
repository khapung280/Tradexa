# Java adapter provenance label isolation

Audit time: 2026-11-21T03:05Z.

Executive verdict: **PASS**.

The adapter no longer emits `DUKASCOPY_LIVE`. A caller can still send that string. Node keeps it as untrusted text and does not use it for candles, strategy eligibility, readiness, or execution. Stage 2B remains **NOT READY**. The recorded snapshot remains **NO VALID SIGNAL**.

## Repository state

Branch `main`. The working tree was already dirty before this task. Unrelated dashboard and downloader files were not changed. No commit or push.

## Constant ownership

`ClosedBarSeries` used to define a public `PROVENANCE` constant with the value `DUKASCOPY_LIVE`. The `Series` constructor assigned it to every series, including invalid and unavailable series. `LiveBars` copied it, and `ProtocolServer.bars` put it in the JSON field `provenance`.

That string was not a signature. Any caller who can write the JSON can send the same text. `demoClient.readBars` already forced `provenance` to `null`.

The constant is now `SOURCE_LABEL`, value `untrusted_adapter_label`. The series field and the JSON field are `sourceLabel`.

## Reference inventory

| Location | Role |
|---|---|
| `ClosedBarSeries.SOURCE_LABEL` | Untrusted marker stamped on every series |
| `LiveBars.sourceLabel` | Copies that marker into the adapter payload |
| `ProtocolServer.bars` | Sends `sourceLabel`. It does not send `provenance` |
| `readAdapterBarMetadata` | Copies `sourceLabel`, or a legacy `provenance` string, into informational text. Trusted provenance is `null` |
| `validateLiveClosedBars` | Ignores every argument and returns `wrong_provenance` |
| `evaluateClosedStrategies` | Passes the caller string into that rejection |
| `sealObservedDataset` / `verifyCandleDataset` | Cannot mint or accept classification `DUKASCOPY_LIVE` |
| `evaluateSignalReadiness` | Requires a verified dataset. The adapter label is not an input |
| `demoPlanningDiagnostics` | Passes `dataset: null` |
| `src/web` | No reference to the string |
| Production database | No column stores the label |

`LIVE_CANDLE_PROVENANCE` remains in `liveCandles.ts` as a named rejected label. No decision compares a caller value with it. Historical reports still mention the old constant. They are not runtime consumers.

## Data flow

Java builds bars, attaches `untrusted_adapter_label`, and sends `sourceLabel`. Node stores that text on `DemoClosedBars.sourceLabel` and sets `provenance` to `null`. Nothing passes either field into `evaluateSignalReadiness`, the strategy, or an order path. The dashboard payload does not contain `DUKASCOPY_LIVE`.

A legacy message that still has `provenance: "DUKASCOPY_LIVE"` is copied only into `sourceLabel`. JSON serialization keeps the characters. It does not create a brand, a digest, or a live classification.

## Change

The weakness was the wire field name `provenance` combined with the value `DUKASCOPY_LIVE`. The value claimed live origin for synthetic and invalid series. Node ignored it, but the adapter was still asserting it.

## Files changed

- `services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/ClosedBarSeries.java`
- `services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/LiveBars.java`
- `services/dukascopy-demo-adapter/src/main/java/com/tradexa/jforexdemo/ProtocolServer.java`
- `services/dukascopy-demo-adapter/src/test/java/com/tradexa/jforexdemo/StageOneTwelveTest.java`
- `src/jforex/demoClient.ts`
- `tests/jforex-adapter-label-isolation.test.ts`

## Adversarial results

| Case | Result |
|---|---|
| 1. Adapter label | Current payload uses `untrusted_adapter_label`. Trusted provenance is null |
| 2. Caller string `DUKASCOPY_LIVE` | Stored as `sourceLabel` only. Validator returns `wrong_provenance` |
| 3. Alias fields | Ignored |
| 4. Nested metadata | Ignored |
| 5. JSON round trip | The text survives. `provenance` stays null |
| 6. Record shaped like a stored row | The text is not reloaded as trust. No production column exists |
| 7. Type assertion | `wrong_provenance` |
| 8. Dashboard payload | Standby, `candles_not_supplied`, body does not contain the live string, orders disabled |
| 9. Strategy input | `INSUFFICIENT DATA` and `wrong_provenance` |
| 10–11. Historical, fixture, and mock seals plus the label | Classification stays non-live. Readiness stays standby |
| 12. Structurally valid bars | Structure can be `valid`. The live validator still rejects them |
| 13–14. Missing trusted dataset and closed flags | Standby, flags false, halt `fail_closed`, no authorization |

No trusted live object was created.

## Verification

Focused tests passed. Full suite: 54 files, 486 tests, passed. `tsc --noEmit` passed. `npm run build` passed.

Java: `mvn -Dtest=StageOneTwelveTest test` compiled the adapter and passed that offline bar test. The adapter process was not started. No broker test was run.

Protected hashes match:

- M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`

`ready=YES` is the dataset marker, not broker readiness.

## Remaining limitation

The label is isolated. It is not live provenance. A genuine Dukascopy callback still cannot be sealed, and this task did not connect.

## Safety

No broker session was started. No order was submitted. No authorization id was created. No execution flag was enabled. `.env` and the protected datasets were not modified. There was no commit, push, or dashboard start.

## Next task

Leave the snapshot at `NO VALID SIGNAL`. Do not connect. The next safe task is to keep new adapter fields from being added to readiness unless they pass `verifyCandleDataset`.
