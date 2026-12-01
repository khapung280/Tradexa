# Trusted Dukascopy candle provenance audit

Audit time: 2026-11-20T18:35Z.

Executive verdict: **PARTIAL**.

A caller can no longer attach `DUKASCOPY_LIVE` to a candle array and have readiness treat it as live. The process also does not mint live provenance. No Dukascopy session was started, so live origin remains unverified. Stage 2B remains **NOT READY**. The recorded snapshot remains **NO VALID SIGNAL**.

## Repository state

No commit, push, or deployment. `.env` was not modified.

Changed:

- `src/jforex/candleProvenance.ts`
- `src/jforex/liveCandles.ts`
- `src/jforex/signalReadiness.ts`
- `src/jforex/demoClient.ts`
- `src/jforex/execution/diagnostics.ts`
- `tests/jforex-candle-provenance.test.ts`
- `tests/jforex-readiness-fixture.ts`
- The readiness, pipeline, trust-boundary, adversarial, margin-safety, and harness tests that supplied candle evidence

## Ingestion architecture

Two separate paths exist.

The historical downloader writes files under `services/dukascopy-downloader`. Those files are historical research. Nothing in this change reads them as live bars.

The live path is the demo adapter. `ClosedBarFetch.read` asks JForex history for completed EURUSD H1 and H4 bars. `ClosedBarSeries` validates them and stamps the constant `DUKASCOPY_LIVE` on every series, including adapter unit-test bars. `LiveBars` copies that constant into the JSON payload. `demoClient.readBars` used to promote the same string.

That constant is not evidence of a fetch. Node now ignores it. `DemoClosedBars.provenance` is always `null`.

No production function chains adapter bars into `evaluateSignalReadiness`. The dashboard passes `dataset: null`.

## Trust boundary

`sealObservedDataset` creates a frozen dataset only for four lineages: `historical_file`, `backtest`, `mock`, and `fixture`. The classification is chosen from the lineage inside the module. There is no argument that selects `DUKASCOPY_LIVE`.

The dataset carries a private brand and a SHA-256 digest of the classification, instrument, timeframes, lineage, ingestion time, candle counts, endpoints, and candle bytes. `verifyCandleDataset` recomputes that digest. A plain object, a copied `DUKASCOPY_LIVE` label, a changed candle, a changed timestamp, or a changed instrument fails verification. A session id cannot be attached, because no live session exists. An unknown or resampling lineage is rejected.

`evaluateSignalReadiness` no longer accepts a provenance string. It verifies the dataset, runs the existing closed-bar checks and the existing strategy, and rejects decisions that do not match. A verified dataset whose classification is not `DUKASCOPY_LIVE` stays on `STANDBY_NO_VALID_SIGNAL` with `wrong_provenance`. It cannot become `SIGNAL_CANDIDATE`, `PREVIEW_REQUIRED`, `PREFLIGHT_BLOCKED`, or `READINESS_REVIEW_REQUIRED`.

The live promotion code remains after that gate. Nothing in this process can satisfy it.

## Candle binding

Each sealed dataset records EURUSD, H1, H4, both series, the candle count, the first and last timestamps, the content digest, the ingestion time, and `ingestionRunId: null`. Historical, backtest, mock, and fixture classifications stay distinct. Mixing two digests or two lineages fails verification. Ingestion older than the three-day live window is `stale_ingestion`.

Signal identity, when a live dataset exists, includes the dataset digest. No live dataset is created, so readiness returns `signalId: null`.

## Strategy

Strategy thresholds are unchanged. A rising fixture is still `standing_ema_not_crossover`. The stored 13:27Z observation is still H1 EMA flat and H4 EMA sell, and it is not submitted as candles. Replacing a candle so the strategy output changes is `forged_signal`. A replayed id does not create a candidate.

## Readiness and margin

Preview recomputation, the 2.0× factor, the 25% utilization cap, the 2% risk cap, and the 2 lot cap are unchanged. For a non-live dataset those checks can still add reason codes, and the state stays standby. Estimated margin stays `brokerVerified: false`. `assessRequiredMargin` still returns `no_required_margin_method`. There is no `READY_TO_EXECUTE` state. Review is not authorization.

## Adversarial results

| Case | Result |
|---|---|
| 1. Observed fixture seal | Seals as `FIXTURE`. Live mint returns null |
| 2. Caller-built array | No brand, `provenance_unverified` |
| 3–5. Historical, backtest, mock | Sealed as those classes, then `wrong_provenance` |
| 6. Fixture metadata changed to live | Verification fails |
| 7. Missing dataset | `candles_not_supplied` |
| 8. Unknown classification | `provenance_unverified` |
| 9. Copied live label | Verification fails |
| 10–11. Changed value or timestamp | Digest changes and the copy fails verification |
| 12–13. Instrument or timeframe | Sealer or verifier rejects it |
| 14–16. Mixed lineage, instrument, or series | Verification fails |
| 17. Stale ingestion | `stale_ingestion` |
| 18. Session id | Sealer returns null |
| 19. Resampling lineage | Sealer returns null |
| 20–23. Duplicate, order, gap, forming bar | Those structural reasons, no candidate |
| 24. Decisions disagree with the strategy | `forged_signal` |
| 25. Standing EMA | `standing_ema_not_crossover` |
| 26. Changed content | New digest, `forged_signal`, no signal id |
| 27. Replayed id | `signalId` stays null |
| 28. Reach review | Not reached |
| 29. Execution flags | All four remain false |
| 30. Authorization or order | `authorizationIssued` false. Planning POST 405. Order POST 403 |

These fixtures are not a Dukascopy fetch.

## Evidence

| Class | Result |
|---|---|
| A and B. Tests | 52 files, 480 tests, passed. `tsc --noEmit` and `npm run build` passed |
| C. Dashboard | The previous listener was PID 24512, running `src/web/server.ts` from this repo. That process tree was stopped and replaced. The new listener is PID 36304 on `127.0.0.1:8787`. `GET /api/demo-planning` returns `STANDBY_NO_VALID_SIGNAL`, `candles_not_supplied`, strategy `NO VALID SIGNAL`, orders disabled, all four execution flags false, halt `fail_closed`, estimated margin `unavailable`, and the user-reported preview not broker-confirmed. The body has no account fingerprint and no authorization id. `POST /api/demo-planning` is 405. `POST /api/order` is 403 |
| D. Live Dukascopy provenance | **NOT PERFORMED** |
| E. Broker | **NOT PERFORMED** |

## Protected data

The hashes match:

- M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`

`ready=YES` is the dataset marker, not broker readiness.

## Remaining blockers

- No live fetch was performed, and this process will not invent one.
- The Java adapter still emits the constant `DUKASCOPY_LIVE`. Node does not accept it. A future fetch needs a content-bound payload created inside the adapter process, not another caller-settable string.
- Broker-confirmed required margin remains unavailable.
- Stage 2B remains NOT READY.

## Next step

Leave the recorded snapshot at `NO VALID SIGNAL`. Do not start a session to force a review state. The next provenance step is a read-only adapter fetch, only when that session is explicitly requested, with the seal created from the bars that fetch returns.

## Safety

No broker session was started. No order was submitted. No authorization id was created. No position was opened. The four execution flags remain false. The halt remains `fail_closed`. Estimated margin remains unverified. The protected files above were not rewritten.
