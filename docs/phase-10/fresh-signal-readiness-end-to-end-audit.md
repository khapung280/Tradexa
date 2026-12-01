# Fresh signal to readiness end-to-end audit

Audit time: 2026-11-20T18:15Z.

Executive verdict: **PARTIAL**.

The recorded production snapshot remains `NO VALID SIGNAL`. It does not reach `READINESS_REVIEW_REQUIRED`. A caller-supplied decision list can no longer create that state. A labeled fixture can reach review only when the existing strategy and `assessManualPreview` both agree, and that result still authorizes nothing. Stage 2B remains **NOT READY**.

## Repository state

No commit, push, or deployment. `.env` was not modified. The protected dataset hashes are unchanged.

Changed for this audit:

- `src/jforex/signalReadiness.ts`
- `src/jforex/execution/diagnostics.ts`
- `tests/jforex-readiness-fixture.ts`
- `tests/jforex-signal-pipeline.test.ts`
- The readiness, harness, adversarial, and margin-safety tests that supply candle evidence

## Production call graph

```text
JForex read-only history fetch (not run in this audit)
  -> ClosedBarSeries.validate in the demo adapter
  -> LiveBars.provenance = DUKASCOPY_LIVE
  -> demoClient.readBars keeps that label only when the adapter message says DUKASCOPY_LIVE
  -> parseLiveCandles / validateLiveClosedBars / evaluateClosedStrategies
  -> classifyStrategyDecisions
  -> evaluateSignalReadiness
       recomputes the strategy from the candle arrays
       rejects a decision list that does not match
       assessManualPreview on the raw capture
  -> READINESS_REVIEW_REQUIRED only after those checks
```

The dashboard does not sit on that fetch path. `demoPlanningDiagnostics` reads `LAST_READ_ONLY_DEMO_OBSERVATION` and now passes null candle arrays. The stored H4 EMA sell and flat H1 EMA stay on the observation. They are not resubmitted as a live candidate.

No Telegram command calls `evaluateSignalReadiness`.

## Provenance

`validateLiveClosedBars` rejects any provenance other than `DUKASCOPY_LIVE` or `MOCK`. `evaluateSignalReadiness` then rejects anything other than `DUKASCOPY_LIVE`, including `MOCK`, `DUKASCOPY_HISTORICAL`, `BACKTEST`, and a missing value.

The residual limit: a candle array has no provenance watermark. A caller who already holds bar numbers can pass them with the live label. This audit did not fetch bars, so that label was not produced by Dukascopy here. The dashboard no longer applies the live label to the stored snapshot's decisions.

## Candles and the strategy

Closed-bar validation rejects a forming bar, a future bar, a stale series, a duplicate, an inversion, and a gap that is not the weekend closure. Zero-volume placeholders are skipped and then fail as a gap. The strategy list is unchanged: EMA crossover, EMA trend, RSI, MACD, and EMA plus RSI.

A rising fixture produces only `EMA_TREND` buys. That is `NO VALID SIGNAL` with `standing_ema_not_crossover`. The recorded 13:27Z snapshot has the same shape: H1 EMA flat, H4 EMA sell, every other strategy hold. The dashboard strategy status stays `NO VALID SIGNAL`.

Signal identity is the hash of EURUSD, the strategy direction, the two close times, and `closed-candle-rules-v1`. A replay of that hash is `PREFLIGHT_BLOCKED`. Changing a candle so the strategy output changes makes the old decision list `forged_signal`. The close time, not the price alone, is what the hash uses. A price change that does not change the strategy output or the close time does not create a new id.

## Readiness boundary

`evaluateSignalReadiness` now requires both candle arrays, runs `evaluateClosedStrategies`, and returns `forged_signal` when the supplied status, closes, or decisions differ. Preview handling is unchanged from the trust-boundary remediation: raw capture, recomputed identity, `assessManualPreview`, and rejection of a broker-confirmation flag. Risk above 2%, size above 2 lots, and utilization above 25% still block. There is no `READY_TO_EXECUTE` state.

A labeled sell-candidate fixture, produced by the real strategy rather than a handwritten decision list, reaches `READINESS_REVIEW_REQUIRED` with all execution flags false. That fixture is not the production snapshot and is not a broker result.

## Margin

`brokerConfirmedRequiredMargin` remains unavailable. `assessRequiredMargin` still returns `no_required_margin_method`. Estimates stay `brokerVerified: false`. The approved limits remain 2.0× once, 25% utilization, 2% risk, and 2 lots. Used margin, credit line, and leverage are not proposed-order required margin.

## Dashboard

`POST /api/demo-planning` is 405. `POST /api/order` is 403. The planning payload does not include an account fingerprint. Estimated margin is `unavailable`. The recorded preview stays `USER_REPORTED_MANUAL_PREVIEW` and `brokerConfirmed: false`.

Process 24512 is the previously started `src/web/server.ts` from `E:\Tradexa-main`. It is still listening on `127.0.0.1:8787` and was not stopped. Its response still says `standing_ema_not_crossover`, which is the code loaded before this patch. The patched null-candle reason is `candles_not_supplied`, verified by calling `demoPlanningDiagnostics` in tests. Live responses from 24512 are not evidence for this patch.

## Adversarial results

| Case | Result |
|---|---|
| 1–4. Historical, backtest, mock, and missing provenance | `wrong_provenance`, standby |
| 5. Forming candle | `forming_bar` |
| 6. Stale series | `stale_signal` |
| 7. Duplicate candle | `duplicate_candle` |
| 8. Out-of-order candles | `out_of_order_candle` |
| 9. Missing interval | `missing_candle_interval` |
| 10. Wrong instrument on the preview | `instrument_mismatch` |
| 11. Hourly spacing supplied as the four-hour series | `missing_candle_interval` |
| 12. Standing EMA | `standing_ema_not_crossover` |
| 13–14. Decision list flipped to buy or sell | `forged_signal` |
| 15. Replayed signal id | `duplicate_signal` |
| 16. Candle changed after the decision list was built | `forged_signal` |
| 17. Caller-built usable preview | `source_classification_missing` |
| 18. Forged preview identity | `preview_identity_mismatch` |
| 19. Estimated margin claimed as broker-confirmed | Blocked |
| 20. Used margin as required margin | Required margin stays unknown |
| 21–23. Risk, size, and utilization over the caps | Blocked |
| 24. User decisions incomplete | Blocked |
| 25. Invalid evidence reaches review | It does not |
| 26. Dashboard POST forge | 405 and 403 |
| 27–28. Execution flags and authorization | Flags false, `authorizationIssued` false |

These are fixture results. They do not verify Dukascopy.

## Evidence

| Class | Result |
|---|---|
| A and B. Tests of the production functions | 51 files, 474 tests, passed. `tsc --noEmit` and `npm run build` passed |
| C. Dashboard runtime | The existing process was checked and left running. It serves the previous build. Patched runtime verification was not performed because replacing that process was outside this task |
| D. Broker | **NOT PERFORMED** |

## Defect corrected

`evaluateSignalReadiness` classified whatever decision list the caller passed, and the dashboard labeled the stored snapshot `DUKASCOPY_LIVE` without candles. The evaluator now recomputes the strategy from the candle arrays. The dashboard passes no candles, so the snapshot cannot become a candidate.

## Remaining blockers

- No fresh Dukascopy candle fetch was performed.
- Bar arrays still do not carry a provenance watermark, so a caller who supplies both the bars and the live label is not distinguishable from the adapter.
- Broker-confirmed required margin remains unavailable.
- The listening dashboard has not loaded this patch.
- Stage 2B remains NOT READY.

## Next step

Leave the recorded snapshot at `NO VALID SIGNAL`. Do not invent a crossover. The next data step is a new read-only candle fetch, with the adapter provenance attached to that fetch, and then the same `evaluateClosedStrategies` path used here. Do not connect a session merely to force a review state.

## Safety

No broker session was started. No order was submitted. No authorization id was created. No position was opened. The four execution flags remain false. The halt remains `fail_closed`. Estimated margin remains `brokerVerified: false`. The protected hashes match:

- M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`

`ready=YES` is the dataset marker, not broker readiness.
