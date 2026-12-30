# PHASE 57 — Genuine Historical Pipeline Success Verification

Verification window: 2026-12-25.  
Scope: historical replay of the existing US stock pipeline on real Alpaca IEX data.  
This phase did not submit, cancel, or modify any Alpaca order. Execution and authorization flags stayed disabled. Strategy thresholds, the approved $10,000 allocation, and risk limits were not changed. `.env` and credentials were not modified. Forex, OANDA, JForex, and Dukascopy were not touched. Nothing was committed or pushed. Phase 58 was not started.

Confirmed findings are labeled separately from remaining design decisions.

## 1. Executive summary

Tradexa can take a genuine historical bullish stock setup from real Alpaca IEX data through Scanner, Entry, Exit, TimeMachine, and Budget.

The first systematically selected candidate that passed both the unchanged production Scanner and a non-late production Entry trigger was:

- Symbol: **PG**
- Scanner session: **2026-10-15** daily breakout
- Entry session: **2026-10-16**
- Replay clock: **2026-10-16 09:50 America/New_York** (`2026-10-16T13:50:00Z`)

That candidate produced a valid Exit plan, a completed TimeMachine replay, and a 12-share Budget proposal under the approved limits.

The pipeline then stopped at **Trader-Risk**. Production Risk requires `trader/orders.json` consumers plus `portfolio.json`, `prices.json`, and `state/broker.json`. None of those files exist in the live `trader/` tree, and no production module writes them. Historical portfolio, price, and broker-state values for 2026-10-16 could not be reconstructed from legitimate saved evidence. Current paper-account values were not substituted.

PaperValidation therefore returned **BLOCK**. It also fetched the **current** paper account (`cash`/`equity` `$100,000`) and stamped `retrieved_at` from the historical replay clock. That is current account state, not 2026-10-16 account state. No historical PaperValidation mode exists.

Final classification: **PARTIAL_SUCCESS**

Tradexa is **not ready** for a genuine Alpaca Paper trade.

## 2. Historical sessions searched

Search method:

1. Load the production 20-stock watchlist.
2. Fetch real Alpaca IEX daily OHLCV with paper IEX credentials overlaid in-process.
3. Replay the unchanged production Scanner strategies on completed daily prefixes (`replayTraderScannerHistory`, `lookAheadUsed: false`).
4. Re-run the unchanged production `runTraderScanner` on the next open session, using only candles completed by that clock.
5. Sort confirmed bullish matches by scanner session date, then watchlist order.
6. For each unique symbol and entry date, fetch real IEX 5-minute bars and evaluate production `evaluateTraderEntry` from 09:50 through 15:30.
7. Accept the first candidate whose Scanner match is still present at the Entry trigger clock and whose Entry trigger is not late.

Data window returned by Alpaca IEX for the 20-symbol universe:

| Item | Value |
| --- | --- |
| Provider | `alpaca_iex` |
| Feed | `iex` |
| Credential source | paper, selected in-process only |
| First daily bar | `2026-08-28T04:00:00.000Z` |
| Last daily bar | `2026-12-24T05:00:00.000Z` |
| Completed daily bars per symbol | 83 |
| Evaluated closes per symbol after the 30-bar minimum | 54 |
| Replay detections | 97 |
| Bullish replay detections | 87 |
| Production Scanner rematches at next-session 15:30 | 83 |
| Replay detections that did not rematch | 4 |

The four rematch failures were rejected. They were not used as candidates:

| Symbol | Setup | Scanner session | Next session | Production rematch |
| --- | --- | --- | --- | --- |
| NFLX | oversold_bounce | 2026-10-30 | 2026-11-02 | `NO_SETUP_FOUND` |
| NFLX | oversold_bounce | 2026-11-02 | 2026-11-03 | `NO_SETUP_FOUND` |
| BAC | oversold_bounce | 2026-10-12 | 2026-10-13 | `NO_SETUP_FOUND` |
| DIS | breakout | 2026-11-25 | 2026-11-27 | `NO_SETUP_FOUND` at 15:30; 2026-11-27 is an early-close session, so that 15:30 clock already treated the same-day daily bar as complete |

Watchlist searched: AAPL, MSFT, NVDA, AMZN, GOOGL, META, TSLA, AVGO, COST, NFLX, JPM, V, JNJ, XOM, UNH, WMT, PG, HD, BAC, DIS.

Approved Scanner rules were left unchanged: `minDailyBars` 30, `breakoutLookback` 20, `breakoutRelativeVolume` 1.5, flag 10/5/8/6/50, RSI 14/30, daily stale age 4 days, quote stale age 15 seconds.

Historical Scanner rematches recorded `stale_quote` because the live quote clock is the current receipt time. Production Scanner still scanned completed daily candles and still returned matches. Quote freshness did not manufacture or suppress the PG daily setup.

## 3. Genuine candidate discovered

Chronological Entry search examined unique confirmed Scanner pairs until the first valid Entry trigger:

| Symbol | Scanner session | Entry session | Setup | Entry result |
| --- | --- | --- | --- | --- |
| BAC | 2026-10-09 | 2026-10-12 | oversold_bounce | expired; no close above range high `$54.91` by 15:30 |
| WMT | 2026-10-14 | 2026-10-15 | breakout | expired; no close above range high `$121.37` by 15:30 |
| V | 2026-10-15 | 2026-10-16 | breakout | expired; no close above range high `$404.64` by 15:30 |
| UNH | 2026-10-15 | 2026-10-16 | breakout | expired; no close above range high `$412.03` by 15:30 |
| WMT | 2026-10-15 | 2026-10-16 | breakout | expired; no close above range high `$119.39` by 15:30 |
| **PG** | **2026-10-15** | **2026-10-16** | **breakout** | **triggered at 09:50, not late** |

PG was the first candidate that satisfied both production Scanner and production Entry on genuine completed candles.

### Scanner evidence at the Entry clock

Production `runTraderScanner` for PG at `2026-10-16T13:50:00Z`:

- `scanStatus`: `SETUPS_FOUND`
- Latest completed daily candle: `2026-10-15T04:00:00.000Z`
- Match: `breakout` / `bullish`
- Detection price: `$157.08`
- Invalidation / resistance: `$156.61`
- Setup score: 100
- All five breakout conditions satisfied
- 2026-10-16 daily candle was not used

Completed PG daily candles immediately before the setup, Alpaca IEX:

| Session stamp UTC | Open | High | Low | Close | Volume |
| --- | --- | --- | --- | --- | --- |
| 2026-10-06T04:00:00Z | 147.86 | 149.66 | 147.11 | 148.42 | 426688 |
| 2026-10-07T04:00:00Z | 148.30 | 149.66 | 147.765 | 147.79 | 332306 |
| 2026-10-08T04:00:00Z | 147.74 | 150.75 | 147.17 | 150.59 | 349104 |
| 2026-10-09T04:00:00Z | 150.57 | 151.58 | 149.97 | 151.23 | 273073 |
| 2026-10-12T04:00:00Z | 151.375 | 153.24 | 150.995 | 153.22 | 183677 |
| 2026-10-13T04:00:00Z | 154.61 | 154.65 | 152.34 | 153.03 | 225963 |
| 2026-10-14T04:00:00Z | 154.65 | 156.61 | 154.285 | 156.56 | 327429 |
| 2026-10-15T04:00:00Z | 158.30 | 159.95 | 156.80 | 157.08 | 530549 |

The 2026-10-15 close `$157.08` is strictly above the prior 20-session high `$156.61`. Relative volume confirmed. Look-ahead was prevented: the Scanner clock was inside the 2026-10-16 session, so the latest completed daily bar was 2026-10-15.

### Entry evidence

Production `checkTraderEntry` for PG ORB at the same clock:

- Status: `triggered`
- Date: `2026-10-16`
- Opening range: high `$158.81`, low `$157.69`, 15 minutes, 3 completed bars
- Trigger bar: 09:45–09:50, close `$159.395`, rounded trigger `$159.40`
- Volume: 10500, `3.15x` opening-range average
- `late`: false
- `minutesSince`: 0
- Closed bars used: 4
- Forming bar at 09:50 was observed and not used as a completed trigger
- Source/feed: `alpaca_iex` / `iex`

Completed 5-minute IEX bars used by Entry:

| Bar start UTC | Open | High | Low | Close | Volume |
| --- | --- | --- | --- | --- | --- |
| 2026-10-16T13:30:00Z | 157.75 | 158.09 | 157.69 | 158.09 | 3236 |
| 2026-10-16T13:35:00Z | 158.05 | 158.71 | 158.05 | 158.64 | 4385 |
| 2026-10-16T13:40:00Z | 158.795 | 158.81 | 158.67 | 158.735 | 2386 |
| 2026-10-16T13:45:00Z | 158.72 | 159.405 | 158.72 | 159.395 | 10500 |

No candidate was injected. The isolated work directories received copies of the existing `trader/config.json` and `trader/paperbroker/config.json` only. Production `trader/entry.json` remained the 2026-12-23 TSLA record.

## 4. Pipeline stages and actual results

All stages used production module functions. The integration orchestrator consumed each previous stage's written output. Replay artifacts were written outside the repository.

| Stage | Production function | Result | Evidence |
| --- | --- | --- | --- |
| 1. Trader-Scanner | `runTraderScanner` | **PASS** | PG bullish breakout on completed 2026-10-15 IEX daily candles |
| 2. Trader-Entry | `checkTraderEntry` | **PASS** | ORB trigger `$159.40` at 09:50 on completed 5-minute IEX bars |
| 3. Trader-Exit | `buildTraderExitPlan` | **PASS** | `or-mid` stop `$158.25`, `1R` target `$160.55`, `stop < entry < target` |
| 4. Trader-TimeMachine | `loadTimemachineChart` + `runTimemachine` | **PASS** with paper IEX overlay | 44 full prior sessions; verdict leaned toward the target, 40.2% vs 26.6% |
| 5. Trader-Budget | `sizeTrade` + `bracketOrder` | **PASS** | 12 whole shares, bound by the 20% / `$2,000` position cap; max loss `$13.80` |
| 6. Trader-Risk | `assessFromFiles` / integration Risk gate | **FAIL** | missing broker state, portfolio, and prices |
| 7. Trader-PaperValidation | `runTraderPaperValidation` | **BLOCK** | Risk did not PASS; local PaperBroker state missing; current account used |

Integration fingerprint chain:

- Plan fingerprint: `a478831b7781abc0`
- Order fingerprint: `eee75acf8514cf9d`
- Integration status: `failed`
- Stopped at: `risk`
- `ordersEnabled`: false
- `orderAuthorized`: false

### Exit plan

```text
PG buy 2026-10-16
entry 159.40 at 9:50 AM
stop 158.25  (opening-range midpoint)
target 160.55 (1R)
flat_by 15:55
```

### Budget proposal

Approved config remained `$10,000` budget, `$50` max loss, 20% max position, `$2,000` max order, 20% cash buffer.

- Quantity: 12
- Binding limit: position cap, 20% of `$10,000` = `$2,000` / `$159.40`
- Risk at stop: `$13.80`
- Prices and portfolio files were absent, so Budget sized at the plan entry from config cash rules

### TimeMachine

At the Entry clock, TimeMachine needed the completed 09:45 bar and at least 20 prior full sessions. Both were present. Last replay bar: `2026-10-16 09:45 ET`. Source: `alpaca_iex`.

Default process credentials, the same path the dashboard TimeMachine page uses, returned `auth_rejected`. Paper overlay succeeded. The live monitor and this isolated integration replay used the paper overlay. The dashboard page still does not.

## 5. Known blockers diagnosed

### TimeMachine `auth_rejected`

Root cause: dashboard GET `/api/trader-timemachine` passes `process.env` and does not call `selectPaperIexEnv`. Default credential source is `market_data` because `.env` does not set `ALPACA_MARKET_DATA_CREDENTIAL_SOURCE`. Those market-data keys currently receive Alpaca `auth_rejected`. Paper keys succeed for the same IEX history GET.

Scanner and Entry dashboard routes already overlay paper credentials. TimeMachine does not.

This defect did not block the isolated historical pipeline, because that replay used the monitor's paper overlay. It still blocks the dashboard TimeMachine page.

Smallest compatible correction: overlay paper IEX credentials on the dashboard TimeMachine route, matching Scanner and Entry. That change was not applied in this phase because it is a dashboard wiring fix and was not required to identify the pipeline stop. It also does not create Risk inputs or a historical PaperValidation mode.

### Missing `trader/orders.json`

`orders.json` is written by Budget after a valid plan. The live tree has no genuine plan that reached Budget, so the file is absent. Risk correctly fails closed when orders are missing.

In the isolated replay, Budget did write a genuine 12-share PG proposal. That file existed only in the isolated work directory.

### Missing portfolio, prices, and broker-state files

Confirmed absent from the live tree:

- `trader/portfolio.json`
- `trader/prices.json`
- `trader/state/broker.json`
- `trader/orders.json`

No production TypeScript writer for the first three files was found. Integration refuses Risk unless all three exist. `assessFromFiles` also requires the portfolio and broker-state files. Missing broker activity must not be treated as zero risk.

Could those inputs be reconstructed for 2026-10-16?

| Input | Legitimate historical evidence available? | Decision |
| --- | --- | --- |
| Portfolio cash/positions on 2026-10-16 | No saved historical portfolio snapshot | Do not invent one |
| Prices at 2026-10-16 09:50 | IEX trigger price exists, but no production prices writer exists | Do not hand-write `prices.json` and call it production |
| Broker activity on 2026-10-16 | No historical `state/broker.json` | Do not treat missing activity as zero |
| Current paper account | Current cash/equity `$100,000`, saved local sync `2026-12-23T05:55:27Z` | Current values are not 2026-10-16 values |
| Approved config budget | `$10,000` exists in `trader/config.json` | Config is not a historical portfolio or broker ledger |

Using the current `$100,000` paper account, or writing fixture portfolio/prices/broker files, would not count as genuine success.

This is a design decision: which production path is allowed to write Risk inputs, and from which account and market evidence. This phase stopped rather than guessing.

### TSLA Entry trigger that was not promoted

On 2026-12-23, production Entry for TSLA triggered at 11:05 AM, price `$391.78`, 11:00 bar close above range high `$391.45`.

Production Scanner for TSLA at `2026-12-23T16:05:00Z` returned `NO_SETUP_FOUND` on completed 2026-12-22 daily candles:

| Strategy | Matched | Rejection |
| --- | --- | --- |
| breakout | no | `no_breakout` |
| bull_flag | no | `impulse_too_weak` |
| bear_flag | no | `flag_range_invalid` |
| oversold_bounce | no | `rsi_not_oversold` |

The pipeline is long-only and scanner-gated. An Entry trigger without a bullish Scanner match is not promoted. That behavior is the existing production rule, not a missed promotion defect.

## 6. Real-data versus fixture evidence

| Evidence | Kind | Counts as Phase 57 success? |
| --- | --- | --- |
| Alpaca IEX daily and 5-minute bars for PG on 2026-10-15/16 | Real historical market data | Yes, for Scanner through Budget |
| Production Scanner, Entry, Exit, TimeMachine, Budget functions | Unchanged production code | Yes, for those stages |
| Isolated copies of approved `config.json` | Existing approved configuration | Yes |
| Phase 45 fixture pipeline | Fixture | No |
| Hand-written portfolio, prices, or broker files | Fabricated account state | No |
| Current `$100,000` paper account stamped with 2026-10-16 `retrieved_at` | Current account, historical clock | No |
| Dashboard TimeMachine with default market-data keys | Live auth failure | Diagnostic only |

PaperValidation account GET was read-only. `networkSubmitCalled` was false. Submission remained disabled.

## 7. Errors and corrective changes

Errors observed:

- TimeMachine default credentials: `auth_rejected`
- Direct Risk assessment: `no portfolio at .../portfolio.json`
- Integration Risk gate: `no broker state at .../state/broker.json: missing activity must not be treated as zero risk`
- PaperValidation reconciliation: `no local PaperBroker state is available for reconciliation`
- PaperValidation verdict: `BLOCK`

Corrective code changes in this phase: **none**.

The remaining failures need a design decision about production Risk-input generation and historical PaperValidation. Implementing writers or a historical mode without that decision would change production behavior or invent account state.

## 8. Tests, typecheck, and build

| Check | Result |
| --- | --- |
| US stock trader tests, 26 files | 403 passed |
| Full `npm test` | 1543 passed, 6 failed |
| Isolated re-run of the 6 failures | 22 passed |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |

The 6 full-suite failures were 5-second timeouts in `tests/oanda-h1-h4-alignment.test.ts`, `tests/startup-pipe.test.ts`, and `tests/jforex-demo-signal-panel.test.ts`. Those files are outside this phase's allowed scope and passed when re-run alone. They are recorded here and were not modified.

Fixture tests still do not replace this historical replay.

## 9. Final classification

**PARTIAL_SUCCESS**

Genuine historical success through Budget was demonstrated on PG 2026-10-16. Risk, and therefore PaperValidation, did not complete from legitimate historical account evidence.

Tradexa is **not ready** for a genuine Alpaca Paper trade.

## 10. Single smallest next action

Decide the production source of truth for Risk inputs, then add the smallest writer that records genuine `portfolio.json`, `prices.json`, and `state/broker.json` from that source, without using fixture values or substituting the current paper account for a historical account.

## 11. Safety confirmation

- Historical replay only.
- No Alpaca order was submitted, cancelled, or modified.
- `ordersEnabled`, `orderAuthorized`, `executionAvailable`, and paper submission remained false.
- Strategy thresholds were not changed.
- The approved `$10,000` allocation and risk limits were not changed.
- `.env` and credentials were not modified.
- Production `trader/` artifacts were not overwritten.
- Forex, OANDA, JForex, and Dukascopy were not touched.
- No commit or push was made.
- Success was not fabricated.
- Phase 58 was not started.
