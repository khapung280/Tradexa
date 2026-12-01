# Live provenance validator hardening

Audit time: 2026-11-21T02:55Z.

Final verdict: **PASS** for this remediation.

`validateLiveClosedBars` no longer treats a caller-supplied label as live provenance. Genuine Dukascopy live provenance remains unavailable. Stage 2B remains **NOT READY**. The recorded snapshot remains **NO VALID SIGNAL**.

## Initial Git state

Branch `main`. The working tree was already dirty: tracked edits in the dashboard and decision tests, plus untracked `src/jforex`, `docs`, and the demo adapter. Those files were left as they were. This task did not commit.

## Root cause

`validateLiveClosedBars` accepted the caller strings `DUKASCOPY_LIVE` and `MOCK`. Either string skipped the provenance rejection and ran the closed-bar checks. A structurally sound series then returned `status: "valid"`. `DUKASCOPY_HISTORICAL` and every other string returned `wrong_provenance` before those checks. The string was the only difference. Readiness does not use this function. `evaluateClosedStrategies` did, so a caller of that function could pass the live label and receive a strategy verdict.

`MOCK` was the same kind of privilege. It was removed with the live label.

## Validator behavior

Before: `DUKASCOPY_LIVE` or `MOCK` reached `validateClosedBarStructure` and could return `valid`. Any other label stopped at `wrong_provenance`.

After: every argument, including those two strings, an object with a `provenance` field, and a TypeScript assertion, returns `wrong_provenance` and an empty candle list. Closed-bar checks remain on `validateClosedBarStructure`, which does not take a provenance label. No new live mint was added. `sealObservedDataset` still cannot emit `DUKASCOPY_LIVE`, and `verifyCandleDataset` still rejects that classification.

## Files changed

- `src/jforex/liveCandles.ts`
- `tests/jforex-live-provenance-validator.test.ts`
- `tests/jforex-live-candles.test.ts`
- `tests/jforex-strategy-signals.test.ts`
- `tests/jforex-signal-pipeline.test.ts`

The dashboard, downloader, strategy rules, readiness states, and order routes were not changed. The Java adapter still has the constant `DUKASCOPY_LIVE`. Node does not accept it.

## Adversarial cases

| Case | Result |
|---|---|
| 1. String `DUKASCOPY_LIVE` | `wrong_provenance` |
| 2. Object property `provenance: "DUKASCOPY_LIVE"` | `wrong_provenance` |
| 3. Historical series with that label | `wrong_provenance`, and a copied live classification fails verification |
| 4. Fixture series with that label | Same |
| 5. Mock series with that label | Same. The old `MOCK` string privilege is gone |
| 6. Backtest series with that label | Same |
| 7. Imitated provenance object | `wrong_provenance` |
| 8. Type assertion to the live string | `wrong_provenance` |
| 9. OHLC changed after sealing | Digest verification fails |
| 10. Instrument or timeframe changed after sealing | Verification fails |
| 11. Structurally valid closed bars | `validateClosedBarStructure` can return `valid`. `validateLiveClosedBars` still returns `wrong_provenance` |
| 12. Existing trusted verification | A fixture seal verifies as `FIXTURE`. A request to seal `DUKASCOPY_LIVE` returns null. No trusted live object can be constructed, so none was fabricated |

`evaluateClosedStrategies` with the live string now returns `INSUFFICIENT DATA` and `wrong_provenance`.

## Verification

Focused tests passed. Full suite: 53 files, 483 tests, passed. `tsc --noEmit` passed. `npm run build` passed.

Protected hashes match:

- M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`

`ready=YES` is the dataset marker, not broker readiness.

The dashboard was **NOT RUNNING** on `127.0.0.1:8787`. It was not started.

Broker connection tests were **NOT PERFORMED**.

## Remaining limitation

This change removes a false privilege. It does not create live provenance. A genuine Dukascopy callback still cannot be sealed, because that requires the separate acquisition design and a broker session, which this task did not start.

## Safety

No broker session was started. No order was submitted. No authorization id was created. No execution flag was enabled. `.env` was not modified. Historical data, the ledger, the scheduler, and the native session were not modified. There was no commit or push, and the dashboard was not restarted.
