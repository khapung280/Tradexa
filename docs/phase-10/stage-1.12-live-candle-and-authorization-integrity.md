# Stage 1.12 — live candles and authorization integrity

Date: 2026-11-20. This adds read-only closed-candle access and tightens the one-time authorization hash. No order was sent, no authorization was issued, and the emergency halt was not cleared.

## Why the candles were stale

The strategy reader was using the native historical files. Those files end on 2026-11-16. The JForex tick connection does not fill that archive, and the three-day freshness rule was not changed. The historical M1 ledger, native M5–D1 files, scheduler, session, and ready marker were not modified.

## Live candle source

The isolated read-only adapter now accepts a `bars` operation. It calls the installed API 2.13.99 methods `getLastTick`, `getPreviousBarStart`, `getTimeForNBarsBack`, and `getBars` for EURUSD bid bars. Shift 0 is the forming bar, so the request ends at the previous bar start. A bar whose close is still in the future is dropped.

H1 and H4 are the strategy timeframes. No other timeframe was required.

Completed bars are checked for missing prices, invalid or future timestamps, duplicates, reversed order, and holes. A Friday-to-Sunday or Friday-to-Monday gap of 20 to 72 hours is the weekend closure. Any other hole is rejected. The series needs at least 200 closed bars. Provenance is `DUKASCOPY_LIVE`. Historical files stay `DUKASCOPY_HISTORICAL`. The live copy is `data/jforex-live/eurusd-closed-bars.json`, which Git ignores. It is not the production database.

## Fresh read

One coherent DEMO read at 2026-11-20T12:36:23.256Z:

| Field | Value | Label |
|---|---|---|
| Account | DEMO, CHF, `isGlobal()` false, state OK | Broker-observed |
| Equity | CHF 10,000, fresh | Broker-observed |
| Used margin | CHF 0 | Broker-observed |
| Leverage | 100, weekend 50 | Broker-observed |
| EURUSD | 1.09804 / 1.09808, age 2,040 ms | Broker-observed, valid when read |
| USDCHF | 0.84094 / 0.84100, age 2,136 ms | Broker-observed, valid when read |
| EURUSD book | 0 filled, 0 pending | Broker-observed |

Latest closed H1 and H4 candles both close at 2026-11-20T12:00:00Z. Provenance `DUKASCOPY_LIVE`. H1 returned 420 bars. H4 returned 303 bars. Both series were valid and inside the existing three-day freshness window. The 12:00 forming bars were not used. These quotes are already outside the 15-second order window.

## Strategy result

**NO VALID SIGNAL.**

On the 12:00 close, EMA 20/50 crossover, RSI 14, MACD 12/26/9, and EMA plus RSI returned hold on both H1 and H4. The continuous EMA 20/50/200 trend rule returned sell on both because the stack was bearish and the close was below EMA 20. That is a standing state, not a new crossover, and the other rules do not agree. No direction, entry, stop, or target is proposed. Gemini was not asked. Phase 9 still returns WAIT with `actionable` false.

## Authorization hash

The hash now includes `holdingHorizon`, `weekendPermission`, and `marginScenario`. Changing either horizon or weekend permission changes the hash. Intraday and overnight require weekend permission false and the normal margin scenario. Weekend and unknown require weekend permission true and the weekend margin scenario. A mismatch is rejected. No authorization id was issued or consumed.

## Emergency halt

A missing halt record is fail-closed. The recorded detail remains `fail_closed` after this task. Reopening the demo database does not clear it. Writing a clear through the ordinary audit note is rejected. A future clear needs a separate reference that this task does not create. The live database still has 0 intents and 0 authorizations.

## Margin and preview

**MANUAL_PREVIEW_REQUIRED.** The desktop helper could not start, and no order control was clicked. The historical CHF 9 / CHF 18 cells are not fresh evidence.

Using this read, the Tradexa estimate for 1,000 EUR is about CHF 9.235 normal and CHF 18.470 weekend. Projected used margin at the weekend reference is about CHF 36.94, or 0.369 percent of equity. That is estimated, not broker-confirmed. The approved 2.0 and 25 percent policy was not changed. The pip value at the adverse USDCHF ask is CHF 8.41 per standard lot. Stop, slippage, and commission are still missing, so this is not a loss estimate.

## Tests

- `npm test`: 42 files, 394 tests passed.
- `npx tsc --noEmit` and `npm run build`: passed.
- Adapter tests: 14 passed, 0 failures. The new closed-bar tests cover forming bars, duplicates, order, gaps, and the weekend closure.
- Downloader compile with tests skipped: passed.
- `git diff --check`: exit 0, with the existing line-ending warnings.

Protected hashes match. The native ready file still starts with `ready=YES`. `.env` and `data/tradexa.db` were not modified. Nothing was committed.

## Still required before an order

Direction, entry, stop, target, selected risk percentage, spread treatment, slippage, commission, holding horizon, weekend permission, and a fresh 1,000 EUR New Order preview. The current strategy result does not supply them. Execution flags remain false.
