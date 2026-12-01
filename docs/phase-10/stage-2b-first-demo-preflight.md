# Stage 2B — first manual EURUSD DEMO preflight

Date: 2026-11-20. This is preparation only. No order was sent, no authorization was issued, and execution was not armed.

Final status: **NOT_READY**. Stage 1.12 later read live H1 and H4 candles that close at 2026-11-20T12:00:00Z. The strategy result on those candles is **NO VALID SIGNAL**. The account read in that stage supersedes the quote table below for current evidence. See `docs/phase-10/stage-1.12-live-candle-and-authorization-integrity.md`.

The strategy result is **INSUFFICIENT DATA**. The order is also **MANUAL_PREVIEW_REQUIRED** and **WAITING_FOR_USER_INPUT**. Those gaps are why it is not ready. A ready result would only mean a separate user decision could be considered. This result does not reach that point.

`orderAuthorized` is false. `executionAvailable` is false. `liveTradingEnabled` is false. `manualDemoExecutionEnabled` is false.

## Account

One read-only connection to `http://platform.dukascopy.com/demo_3/jforex_3.jnlp` succeeded at 2026-11-20T12:15:00.631Z. Authentication was not retried. The desktop session was not used and was not logged out. The earlier 12:05Z snapshot is no longer current evidence.

| Field | Value | Label |
|---|---|---|
| Account type | DEMO | Broker-observed |
| Currency | CHF | Broker-observed |
| `isGlobal()` | false | Broker-observed |
| Account state | OK | Broker-observed |
| Equity | CHF 10,000, fresh | Broker-observed |
| Used margin | CHF 0 | Broker-observed |
| Leverage | 100 | Broker-observed |
| Weekend leverage | 50 | Broker-observed |

Dedicated demo credential names were missing. The legacy names were present and were mapped in that process only. Both read-only flags were set in that process only and were cleared after shutdown. User and Machine variables and `.env` were not changed. Values were not printed.

## Quotes

Source: `dukascopy_jforex_demo`. Both were valid when received: positive prices, ask not below bid, and age under 15 seconds. They are already outside the authorization window and cannot be reused for an order.

| Instrument | Bid | Ask | Broker time | Local receipt | Age |
|---|---:|---:|---|---|---:|
| EURUSD | 1.09636 | 1.09639 | 2026-11-20T12:15:00.573Z | 2026-11-20T12:15:02.561Z | 1,988 ms |
| USDCHF | 0.84173 | 0.84178 | 2026-11-20T12:15:00.513Z | 2026-11-20T12:15:02.661Z | 2,148 ms |

The adverse USDCHF ask is 0.84178. At that rate, one standard lot has a pip value of CHF 8.4178. That is a conversion factor, not a trade loss.

## Strategy

The five existing Phase 7 and Phase 8 rules were evaluated on the latest closed H1 and H4 candles: EMA 20/50 crossover, continuous EMA 20/50/200 trend, RSI 14 reversal, MACD 12/26/9 crossover, and EMA 20/50 plus RSI 14. No parameters were changed. Gemini was not asked for a direction. Phase 9 still returns WAIT, with `actionable` false.

The native dataset ends on 2026-11-16. The last H1 candle closes at 2026-11-16 07:00 UTC. The last H4 candle closes at 2026-11-16 08:00 UTC. Both are older than the 3-day live-candle limit, so the result is **INSUFFICIENT DATA**. The current broker quote is not a suitable strategy entry. The strategy fill is the next candle open, and that open has already passed.

On those old bars, four rules returned hold. The continuous EMA trend rule was in a sell state because EMA 20 was below EMA 50, EMA 50 was below EMA 200, and the close was below EMA 20. That is historical strategy output, not a current SELL candidate, and the other rules did not agree. No direction, entry, stop, or target is proposed.

The strategy stop and target are configured pip distances from the entry. No live distance has been selected. The backtest default is not used as an order level. Support and resistance were not turned into a stop or target.

## Risk and margin

No selected risk percentage, spread treatment, slippage, commission, stop, or holding horizon was supplied. Unknown costs were not treated as zero, so the monetary loss is incomplete. The 2 percent cap was not selected.

CHF risk budgets at the fresh equity, not losses and not a selection:

| Risk | Budget |
|---:|---:|
| 0.25% | CHF 25 |
| 0.50% | CHF 50 |
| 1% | CHF 100 |
| 2% cap | CHF 200 |

The candidate size remains 1,000 EUR, 0.01 lots, API amount 0.001. Because the holding horizon is unknown, the weekend margin is the conservative reference.

Using this read's EURUSD ask, USDCHF ask, and observed leverage, the Tradexa estimate for 1,000 EUR is CHF 9.229 normal and CHF 18.458 weekend. Both figures are **ESTIMATED**. Projected used margin is CHF 0 plus 2.0 times the weekend estimate, CHF 36.917. Projected utilization is 0.369 percent of CHF 10,000. That estimate is under the 25 percent cap and is not broker-confirmed required margin. A gap or extra slippage can lose more than a planned stop.

## Manual preview

**MANUAL_PREVIEW_REQUIRED.** The desktop helper could not start, so the New Order window was not inspected and no order control was clicked. The historical CHF 9 / CHF 18 cells are user-supplied references, not fresh evidence.

A later preview needs DEMO, CHF, exactly 1,000 EUR, required margin, weekend required margin, the preview time, and EURUSD and USDCHF quotes from that same moment. All of it must be no older than 15 seconds.

## Reconciliation and halt

The broker EURUSD book was available: 0 filled orders, 0 pending orders, filled API amount 0. The local demo database has 0 intents, 0 authorizations, 0 broker rows, 0 positions, and 0 reconciliation rows. No discrepancy was found. No row was added or cleared on this read.

The database is WAL, foreign keys are on, and Git ignores `data/`. The emergency halt remains `fail_closed`. It was not cleared. Execution stays blocked until a separate authorization.

## Protection and authorization

The eight-argument submit method is the one that can carry both prices. `CREATED` is not acceptance. A zero stop or target removes protection. The short overload is not the protection path. Broker acceptance is **NOT VERIFIED**. No test order was sent. A rejection of attached protection must leave the order rejected rather than an unprotected position.

The existing one-time authorization can bind the demo account, EURUSD, direction, units, lots, API amount, entry quote, stop, target, risk percentage, USDCHF conversion, spread, slippage, commission, margin preview, policy version `2026-11-20`, and expiry. The guarded hash also binds equity, used margin, account state, and the halt flag. It does not bind the holding horizon. Changing a bound field changes the hash. No authorization id was issued or consumed.

## Tests

- `npm test`: 41 files, 390 tests passed.
- `npx tsc --noEmit` and `npm run build`: passed.
- Adapter tests: 11 passed, 0 failures.
- Downloader compile with tests skipped: passed.
- `git diff --check`: exit 0, with the existing line-ending warnings.

Protected hashes still match. The native ready file still starts with `ready=YES`. `.env` and `data/tradexa.db` were not modified. Nothing was committed.

## Next step

Do not authorize or send the order. A later decision needs current closed candles, an agreed strategy signal or an explicit user direction, a stop, a target, the cost inputs, a holding horizon, and a fresh 1,000 EUR New Order preview. This document is not that decision.
