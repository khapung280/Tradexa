# Tradexa Current Dashboard Audit

Inspection only. Dashboard URL: `http://127.0.0.1:8787`.  
Inspection time: Wednesday 23 December 2026, about 11:36 AM New York / 10:21 PM Nepal.  
This report describes the existing dashboard as implemented and as currently displayed. It does not change any code, settings, credentials, risk limits, authorization flags, or trading state.

Two kinds of facts are kept separate:

- **Live observation**: what the running dashboard and read-only APIs returned during this inspection.
- **Source-code behavior**: what the code is written to do, including statuses that were not showing live.

Test fixtures are mentioned only when the code itself labels fixture data.

---

## 1. Dashboard Structure

The page title is **Tradexa**. The header says **Monitoring terminal** and **MONITORING ONLY. LIVE MODE NOT AVAILABLE. No orders.**

Left navigation groups:

**Monitor**
- Overview
- Markets
- Decisions

**Analysis**
- Performance
- Risk

**Control**
- Settings
- Demo signal
- OANDA readiness

**Stocks**
- Stocks
- Trader scanner
- Stock monitor
- Trader entry
- Trader exit
- Trader time machine
- Trader risk
- Trader integration
- Trader PaperSim
- Trader PaperBroker
- Trader PaperValidation
- Trader PaperReadiness
- Trader PaperBudget

There are no extra tabs inside a page. Each nav button loads one page into the main area.

### Overview

Live observation: the page loaded.

Sections and cards:

- **System overview** with badge **RECENT**
- Cards: **Overall status**, **Mode**, **Collector**, **DEMO broker**, **Dashboard API**, **Last accepted candle**
- **Signal readiness**
- **Market clock & candle schedule** with **H1** and **H4** cards
- **Collector control** with cards **Collector**, **Java adapter**, **Supervisor**, **Recovery**, **Last heartbeat**, **Run**, **H1 epoch**, **H4 epoch**, **Last accepted H1**, **Last accepted H4**, and a disabled **Resume collector** button
- **System status** with cards **DEMO connection**, **DEMO session**, **Collector process**, **Broker adapter**, **Active run**, **Last recorded run**, **Heartbeat**, **Heartbeat age**, **Collection health**, **Last candle accepted**, **Supervisor task**, **Supervisor process**, **Latest exit**, **Dashboard API**
- **DEMO candle collection** with **H1** and **H4** progress cards, **Accepted candle activity**, **System activity**, **Rejected callbacks**
- **Market** with cards **Symbol**, **Current quote**, **Historical CSV**, **Recorded DEMO snapshot**
- **Strategy readiness** table columns: Timeframe, Strategy, Decision, Status, Reason
- **Signal**
- **Risk and execution safety** with cards **Mode**, **Orders**, **Order authorized**, **Execution available**, **Manual DEMO execution**, **LIVE trading**, **Emergency halt**, **Risk limits**, **Lifecycle**
- **Recent events** with a Category filter

Live Overview values: Overall status **DISCONNECTED**. Mode **DEMO_PLANNING_AND_TESTING_ONLY**. Collector **stopped**. DEMO broker **stopped**. Dashboard API **ok**. Last accepted candle **2026-12-05 12:45 NPT**. Signal readiness **DATA_GAP**. Orders **off**. Order authorized **false**. Execution available **false**. LIVE trading **false**. Emergency halt **fail_closed**. Lifecycle **NO_ORDER_SUBMISSION**.

### Markets

Source-code behavior: EURUSD market intelligence page.

- Heading **Market intelligence**
- Timeframe selector: M5, M15, M30, H1, H4, D1
- Cards: Instrument, Bid / ask, H1 active epoch, H4 active epoch, H1 accepted, H4 accepted, Source
- Candle chart
- Indicator cards: timeframe trend, Indicators, Zones, H4 trend

### Decisions

Live observation: the page loaded.

- Heading **Ten-decision consensus**
- Badge **DATA_GAP**
- Table columns: Strategy, H1 decision, H4 decision, Status
- Heading **Stored assessments**
- Live text: **Decision history requires the local DASHBOARD_TOKEN. No order was sent.**

### Performance

Source-code behavior:

- Heading **Historical simulations**
- Table columns: Strategy, Timeframe, Sample, Start, End exclusive, Trades, Net, PF before costs, PF after costs, Drawdown, Costs, Assumptions
- Empty state heading: **INSUFFICIENT PERFORMANCE DATA**

Live API observation: 12 catalog rows were returned. This page was not opened in the browser during this inspection.

### Risk

Source-code behavior:

- Heading **Configured limits**
- Cards: Maximum risk, Maximum lots, Daily loss limit, Broker P/L, Account equity
- Heading **Risk source**
- Chat id field and **Load user-reported status** button

Live API observation: Maximum risk 2, Maximum lots 2, Daily loss limit 100, Broker P/L **NOT VERIFIED**, Account equity **NOT VERIFIED**.

### Settings

Source-code behavior:

- Heading **Local configuration**
- **Market data**: Symbol, Data mode, Preferred timeframe, Live quote, Configured feed
- **Strategy and assessment**: AI provider configured
- **Connection**: Dashboard token field

Live API observation: Symbol **EURUSD**. Data mode **HISTORICAL**. Live quote **unavailable**. Configured feed **no**. AI provider configured **yes**.

### Demo signal

Source-code behavior:

- Heading **DEMO signal**
- Panel state, consensus, environment, H1/H4 accepted counts, continuity, last rejection
- Heading **Candidate**
- Optional tables **H1 decisions** and **H4 decisions**

Live API observation: panel state **DATA_GAP**, detail **insufficient_history/insufficient_history**.

### OANDA readiness

Source-code behavior: one **OANDA readiness** card covering environment, account health, instrument, bid/ask, H1/H4 candles, signal, component gates, risk, calculation, and remaining blockers.

Live API observation: overall readiness **BLOCKED**, trade ready **false**.

### Stocks

Live observation: the page loaded.

- Eyebrow **TSLA paper monitoring**
- Heading **Stocks**
- Flags: **PAPER_MODE**, **STOCK_EXECUTION_DISABLED**, **NO_ORDER_SUBMISSION**, **IEX_DATA_FEED**, **INSUFFICIENT_DATA**
- Button **Refresh stock snapshot**
- Cards: **Broker**, **Session**, **Execution**
- **Alpaca Paper account**
- **Positions** table: Symbol, Shares, Value, Unrealized P/L
- **Open paper orders** table: Symbol, Side, Status, Qty, Limit
- **TSLA quote**
- **Scanner setups** table: Setup, Lifecycle, Candle, Origin
- **Confirmed triggers and plans** tables: Setup/Status/Trigger/Origin; Plan/Status/Entry/Stop/Target; Proposal/Status/Shares/Origin
- **Time Machine**
- **Risk decisions** table: Decision, Status, Reasons
- **Pending human approvals** table: Symbol, Side, Qty, Entry, Stop, Target, Max loss, Risk, Proposed, Expires, Status

### Trader scanner

Live observation: the page loaded.

- Heading **Trader scanner**
- Filters: Market, Exchange, Setup, Symbol, **Scan**
- Results table: Symbol, Exchange, Setup, Direction, Score, Latest candle, Freshness, Price, Invalidation
- **Strategy counts**: Strategy, Scanned, Setups, Rejected, Rejection reasons
- **Setup explanations**: Symbol, Strategy, Direction, Detection time, Satisfied, Missing, Score, Invalidation, Freshness, Rejection
- **Rejected evaluations**: Symbol, Strategy, Direction, Detection time, Rejection, Satisfied, Missing, Score, Invalidation, Freshness, Source, Feed
- **Experimental calibration** table

Live display: Scan status **NO_SETUP_FOUND**. Symbols scanned **20**. Valid setups **0**. Results table **No rows.**

### Stock monitor

Live observation: the page loaded. This is the main live US stock page.

- Eyebrow **US stock monitoring terminal, read-only**
- Heading **Live stock monitoring**
- Refresh selector: 5s, 8s, 10s
- Status strip: **Session**, **New York**, **Worker**, **Feed**, **Last successful market data**
- **Watchlist** table
- Chart heading such as **AAPL 5m completed candles**, with **1m** and **5m** buttons
- **Volume** chart
- **Scanner activity** table
- **Candidate alerts** table
- **Pipeline stage evidence**
- **Paper trade proposal**
- **Monitoring errors and data freshness**

### Trader entry

Live observation: the page loaded.

- Heading **Trader entry**
- Filters: Mode, Symbol, Setup, Interval, Level, Min volume x, Provider, **Check**, **Monitor**
- Result fields: display status, symbol, setup, interval, date, opening range high/low, custom entry level, latest completed close, distance, volume confirmation, entry status, trigger time/price, data time, reason
- Optional **Watchlist** table: Symbol, Status, Range high, Level, Last close, Distance, Trigger, Explanation

### Trader exit

Source-code behavior:

- Heading **Trader exit**
- Filters: Mode, Source, Symbol, Entry, OR high, OR low, Setup, Stop, Target, ATR provider, **Plan**
- Plan fields: symbol, date, setup, side, entry, stop, target, risk a share, reward:risk, flat by, optional ATR

Live API observation: a stored TSLA plan exists for 2026-12-23 with entry 391.78, stop 388.85, target 397.64. This page was not opened in the browser during this inspection.

### Trader time machine

Source-code behavior:

- Heading **Trader time machine**
- Filters: Provider, Until, Seed, **Run**
- Result lines and a text chart

Live API observation: error **auth_rejected**, no result.

### Trader risk

Source-code behavior:

- Heading **Trader risk**
- PASS/BLOCK counts, daily risk, trades placed, per-order verdicts

Live API observation: error **no orders file (run trader-budget first) at trader/orders.json**.

### Trader integration

Source-code behavior:

- Heading **Trader integration**
- Status, date, assessed time, reason, candidate cards, stage lines

Live API observation: status **failed**, reason **no scanner setup. Entry was not considered.**, checked at **2026-12-23T05:55:36Z**.

### Trader PaperSim

Source-code behavior:

- Heading **Trader PaperSim**
- Simulated cash, equity, buying power, P&L
- **Open positions**, **Pending orders**, **Closed trades**, **Simulated fills**

Live API observation: **No PaperSim state at trader/papersim/state.json yet.**

### Trader PaperBroker

Live observation: the page loaded.

- Heading **Trader PaperBroker**
- Environment, submission enabled, account status, paper verified, masked account number, cash, buying power, equity, trading blocked, account blocked, last successful synchronization
- **Open positions**, **Open orders**, **Filled orders**, **Partial fills**, **Rejected orders**, **Reconciliation discrepancies**

### Trader PaperValidation

Source-code behavior:

- Heading **Trader PaperValidation**
- Verdict, paper verified, fresh snapshot, environment, cash, equity, buying power, reconciliation
- **Open positions**, **Open orders**, **Pipeline stages**, **Discrepancies**

Live API observation: verdict **BLOCK**, reason **no scanner setup. Entry was not considered.**, reconciliation **MATCHED**.

### Trader PaperReadiness

Live observation: the page loaded.

- Heading **Trader PaperReadiness**
- Budget, allocation, remaining, cash buffer, max loss, max order, max position, daily loss, max trades/day, max concurrent, min reward:risk, allowed symbols
- Verdict, provider/feed, historical coverage
- **Data-quality checks**
- Scanner summary and paper snapshot
- **Pipeline stages**
- **Blockers**

### Trader PaperBudget

Live observation: the page loaded.

- Heading **Trader PaperBudget**
- Configuration status, configured allocation, remaining allocation, maximum loss per trade, cash buffer, buying power, max daily loss, max concurrent positions
- **Missing fields**
- **Blockers**

---

## 2. Stock Monitor Table

The Stock monitor **Watchlist** table columns, in display order:

| Order | Column | What it shows | Where the data comes from |
| --- | --- | --- | --- |
| 1 | **Symbol** | Ticker, with the company name under it | `DEFAULT_TRADER_SCANNER_UNIVERSE` in `src/trader-scanner/universe.ts`. The watchlist row fields are `symbol` and `name`. |
| 2 | **Last** | Last price, shown to 2 decimal places. Empty values show as `—`. | Prefer the latest Alpaca IEX minute-bar close. If that bar is missing, use the latest quote midpoint. The midpoint is used only when bid > 0 and ask > 0. |
| 3 | **Chg** | Dollar change versus previous completed close. Positive values get a `+`. | `last_price - previous_close`. Previous close is the latest completed daily close before today New York, or the prior completed daily close if today's daily candle is already complete. |
| 4 | **Chg %** | Percent change versus previous completed close, shown with a `%` sign. | `((last_price - previous_close) / previous_close) * 100`. |
| 5 | **Quote time** | UTC timestamp of the price used for Last. | Minute-bar timestamp if a minute bar exists; otherwise the quote timestamp. |
| 6 | **Freshness** | One of `LIVE`, `DELAYED`, `STALE`, `MARKET CLOSED`, `DATA UNAVAILABLE`. | Computed in `src/trader-market-monitor/watchlist.ts` from session, price presence, and age. |
| 7 | **Scanner** | One of `Setup detected`, `No setup`, `Rejected`, `Waiting for completed candle`, `Data unavailable`. | Built from the daily scanner evaluations for that symbol. |
| 8 | **Setup** | Matched setup type, or `—`. | Matched scanner `setup_type`, or a candidate setup type if a candidate exists. Live rows currently show `—`. |
| 9 | **Entry** | Candidate entry-stage status, or `—`. | Filled only when a candidate exists for that symbol. Live rows currently show `—`. |

The UI rounds **Last**, **Chg**, and **Chg %** for display. Example from the 11:35 AM New York browser snapshot: AAPL Last **341.25**, Chg **-0.37**, Chg % **-0.11%**, Quote time **2026-12-23T16:33:00Z**, Freshness **LIVE**, Scanner **Rejected**, Setup **—**, Entry **—**.

The same page also has a **Scanner activity** table, in display order:

1. **Symbol**
2. **Strategy** — Breakout, Bull Flag, Bear Flag, Oversold Bounce
3. **Result** — Setup detected, Waiting for completed candle, Data unavailable, Rejected, or No setup
4. **Detected** — completed daily candle timestamp
5. **Rejection** — scanner rejection reason, or `—`

And a **Candidate alerts** table, shown only when a genuine candidate exists:

1. Time
2. Symbol
3. Setup
4. Trigger
5. Entry
6. Exit
7. TimeMachine
8. Budget
9. Risk
10. PaperValidation

Live observation: Candidate alerts currently says **No genuine candidate is recorded. No example candidate is shown.**

---

## 3. Watchlist

The Stock monitor watchlist is the fixed 20-symbol starter universe. It is not typed in on the dashboard and it is not full NASDAQ/NYSE coverage.

Configured symbols, in display order:

1. AAPL — Apple Inc. — NASDAQ
2. MSFT — Microsoft Corporation — NASDAQ
3. NVDA — NVIDIA Corporation — NASDAQ
4. AMZN — Amazon.com, Inc. — NASDAQ
5. GOOGL — Alphabet Inc. — NASDAQ
6. META — Meta Platforms, Inc. — NASDAQ
7. TSLA — Tesla, Inc. — NASDAQ
8. AVGO — Broadcom Inc. — NASDAQ
9. COST — Costco Wholesale Corporation — NASDAQ
10. NFLX — Netflix, Inc. — NASDAQ
11. JPM — JPMorgan Chase & Co. — NYSE
12. V — Visa Inc. — NYSE
13. JNJ — Johnson & Johnson — NYSE
14. XOM — Exxon Mobil Corporation — NYSE
15. UNH — UnitedHealth Group Incorporated — NYSE
16. WMT — Walmart Inc. — NYSE
17. PG — Procter & Gamble Company — NYSE
18. HD — Home Depot, Inc. — NYSE
19. BAC — Bank of America Corporation — NYSE
20. DIS — Walt Disney Company — NYSE

How it is populated:

- Source code always starts from `DEFAULT_TRADER_SCANNER_UNIVERSE`.
- `TRADER_SCANNER_UNIVERSE` can narrow that list. This inspection did not find that variable in `.env`.
- The monitor worker builds one watchlist row per universe symbol on each poll.
- The same 20 symbols are also the paper-budget `allowed_symbols` list in `trader/config.json`.
- The Trader scanner page can filter by exchange or one symbol, but the Stock monitor watchlist itself stays the 20-symbol list.

Live observation: Watchlist **20/20**. All 20 symbols were present.

---

## 4. Live Market Data

### Last price

Source-code behavior:

- Prefer the latest IEX minute-bar close.
- If no minute bar is available, use the latest quote midpoint.
- Quote midpoint is `(bid + ask) / 2` only when both bid and ask are greater than 0.
- If no usable price exists, Last is empty and freshness becomes **DATA UNAVAILABLE** or **MARKET CLOSED**.

Live observation at 16:35:56Z: AAPL Last **341.19**, TSLA Last **392.76**, COST Last **1046.37**. These are IEX minute-bar closes from the monitor snapshot, not SIP consolidated prices.

### CHG

Dollar change versus the previous completed daily close. Live AAPL example at 16:35:56Z: **-0.43** from previous close **341.62**.

### CHG %

Percent change versus the same previous close. Live AAPL example: **-0.1259** in the API, shown as about **-0.13%** after 2-decimal display.

### Quote time

UTC timestamp of the minute bar or quote used for Last. Live example: most rows used **2026-12-23T16:35:00Z**. COST used **2026-12-23T16:33:00Z**.

### Freshness

Watchlist freshness uses the age of the price timestamp while the cash session is open.

When a minute bar is present:

- **LIVE**: age 90 seconds or less
- **DELAYED**: age more than 90 seconds and 180 seconds or less
- **STALE**: age more than 180 seconds

When only a quote is present:

- **LIVE**: age 15 seconds or less
- **DELAYED**: age more than 15 seconds and 60 seconds or less
- **STALE**: age more than 60 seconds

Other statuses:

- **MARKET CLOSED**: cash session is closed and a last price exists
- **DATA UNAVAILABLE**: no usable last price, or the cash session is open and the price timestamp is missing

Scanner quote freshness is a separate 15-second rule. A quote older than 15 seconds is recorded as issue `stale_quote` with the text **The latest quote is stale. Completed daily candles were still scanned.** That warning does not by itself change watchlist freshness from LIVE to STALE, because the watchlist uses the minute-bar age rules above.

Daily scanner freshness:

- **fresh**: completed daily candles passed validation
- **stale**: latest completed daily candle is older than 4 days, or a scan result inherited a stale quote
- **unknown** / **unavailable**: provider or scan data missing

Chart status on the Stock monitor:

- **LIVE**: cash session open and completed intraday candles exist
- **MARKET CLOSED**
- **STALE**: chart refresh failed and a cached snapshot is shown
- **DATA UNAVAILABLE**

Live observation at 16:35:56Z: watchlist freshness **LIVE 19**, **DELAYED 1** (COST). Scanner freshness **fresh**. Chart for AAPL 5m showed **LIVE**, last completed candle **2026-12-23T16:30:00Z**.

### Data provider and feed

Live Stock monitor display: **alpaca_iex / iex**, credential source **paper**.

The dashboard API hard-codes credential source **paper** for the trader scanner and market monitor. The Stocks page is a separate older TSLA paper-monitoring path and currently cannot read Alpaca.

IEX is a single-venue feed. It is not the full US consolidated tape.

### Refresh / poll interval

Two different clocks exist:

- Backend monitor poll: **60000 ms** during the cash session, **300000 ms** when the cash session is closed. Minimum poll is 30 seconds. Rate-limit backoff is 120 seconds.
- Browser Stock monitor refresh: default **8 seconds**, selectable **5s / 8s / 10s**. During this inspection the open browser tab was set to **10s**.

The New York clock on the page updates every second. Closing the browser does not stop the backend worker.

Live observation: worker **running**, owner **dashboard**, health **ok**, poll interval **60000 ms**, last successful market data **2026-12-23T16:35:56Z**.

### What LIVE, STALE, and other statuses mean

On the watchlist:

- **LIVE**: a usable price exists, the cash session is open, and the price timestamp is inside the live age limit.
- **DELAYED**: a usable price exists, the cash session is open, and the price is older than the live limit but still inside the delayed limit.
- **STALE**: a usable price exists, the cash session is open, and the price is older than the delayed limit.
- **MARKET CLOSED**: the cash session is closed.
- **DATA UNAVAILABLE**: the dashboard has no usable price to show.

On the monitor health banner:

- Worker health can be **ok**, **stale**, **stopped**, or **error**.
- A stale-data banner appears when the poll is stale, daily freshness is stale/unavailable, or any watchlist row is **STALE** or **DATA UNAVAILABLE**.
- Live observation: no stale-data banner. Health **ok**. `data_stale` **false**.

A **LIVE** watchlist row can still sit next to the scanner warning **The latest quote is stale**, because those two checks use different age limits.

---

## 5. Scanner

The production scanner uses completed daily candles only. It evaluates four strategies for every scanned symbol: **breakout**, **bull_flag**, **bear_flag**, **oversold_bounce**.

### Scan statuses

`scanStatus` values:

- **DATA_UNAVAILABLE**: provider unavailable, or zero symbols scanned
- **NO_SETUP_FOUND**: symbols were scanned and no strategy matched
- **SETUPS_FOUND**: at least one strategy matched

Live observation: **NO_SETUP_FOUND**, 20 scanned, 0 valid setups. Latest completed daily candle **2026-12-22T05:00:00.000Z**.

### Watchlist scanner statuses

These are the words shown in the Stock monitor **Scanner** column:

- **Setup detected**: at least one strategy matched
- **No setup**: no match and no rejection reason
- **Rejected**: no match and at least one rejection reason exists
- **Waiting for completed candle**: a rejection reason contains forming, incomplete, or waiting
- **Data unavailable**: scan status is DATA_UNAVAILABLE or the symbol has no evaluations

Live observation: all 20 watchlist rows showed **Rejected**.

The user asked about REJECTED, WAITING, and CANDIDATE. Those exact uppercase words are not the watchlist Scanner column values. The implementation uses the title-case watchlist statuses above, plus separate monitor and candidate statuses listed later.

### Monitor statuses

Stock monitor session/status values:

- **MONITORING**: initial cycle status before a final result is chosen
- **NO_SETUP_FOUND**
- **CANDIDATE_DETECTED**
- **CANDIDATE_BLOCKED**
- **READY_FOR_EXPLICIT_PAPER_AUTHORIZATION**
- **DATA_UNAVAILABLE**
- **MARKET_CLOSED**

The page label **No setup found** is the display form of **NO_SETUP_FOUND**.

### Candidate statuses

If a genuine scanner setup appears, a candidate can be:

- **CANDIDATE_DETECTED**
- **CANDIDATE_WAITING**
- **CANDIDATE_BLOCKED**
- **READY_FOR_EXPLICIT_PAPER_AUTHORIZATION**

Observation stage statuses: **PASS**, **BLOCK**, **WAITING**, **NOT_RUN**, **ERROR**.

### Rejection reasons and triggers

Production strategy rejection reasons:

| Reason | Strategy | Trigger |
| --- | --- | --- |
| `insufficient_history` | all | Not enough completed daily candles for that strategy window |
| `invalid_resistance` | breakout | Lookback resistance is not greater than 0 |
| `false_breakout` | breakout | Latest high is above resistance, but the close is not strictly above resistance |
| `no_breakout` | breakout | Latest close is not strictly above the 20-day resistance |
| `relative_volume_unconfirmed` | breakout | Close broke resistance, but latest volume is below 1.5 times the lookback average |
| `missing_volume` | breakout | Volume was missing, so relative-volume confirmation was not assumed |
| `impulse_too_weak` | bull_flag / bear_flag | Prior 10-bar impulse is smaller than 8% in the required direction |
| `flag_range_invalid` | bull_flag / bear_flag | Later 5-bar range is wider than 6% of the latest close, or high is not above low |
| `flag_retrace_invalid` | bull_flag / bear_flag | Flag retrace is outside 0% to 50% of the pole move |
| `flag_reversed_impulse` | bull_flag / bear_flag | Flag fully reversed the impulse |
| `rsi_not_oversold` | oversold_bounce | Previous completed RSI(14) is not strictly below 30 |
| `falling_without_reversal` | oversold_bounce | Latest close is not strictly above the previous close |
| `no_stabilization` | oversold_bounce | Latest candle neither holds the prior low nor closes above its open |

A flag can still match even if continuation is missing. Continuation is scored, but production flag detection does not reject solely for missing continuation.

Experimental calibration, isolated from production, can also reject with:

- `continuation_unconfirmed`
- `volume_unconfirmed`

Scan issue codes, which are data problems rather than strategy rejections:

- `invalid_symbol`
- `provider_unavailable`
- `insufficient_history`
- `invalid_candle`
- `duplicate_candles`
- `incomplete_candle`
- `stale_data`
- `missing_volume`
- `stale_quote`
- provider fetch errors such as `auth_rejected`

Live rejection counts from the 16:35:56Z monitor snapshot, 80 strategy rows across 20 symbols:

- `no_breakout`: 17
- `impulse_too_weak`: 33
- `rsi_not_oversold`: 20
- `flag_range_invalid`: 7
- `relative_volume_unconfirmed`: 1 (AMZN breakout)
- `false_breakout`: 2 (META, NFLX)

Live examples from Scanner activity:

- AAPL Breakout **Rejected** `no_breakout`
- AAPL Bull Flag **Rejected** `impulse_too_weak`
- AAPL Oversold Bounce **Rejected** `rsi_not_oversold`
- AMZN Breakout **Rejected** `relative_volume_unconfirmed`
- META Breakout **Rejected** `false_breakout`

The watchlist **Scanner** column stores only the first rejection reason for the symbol. For AAPL that stored reason is `no_breakout`. The other three AAPL strategy rejections are visible in Scanner activity.

---

## 6. Setup and Entry

### What appears in Setup

On the Stock monitor watchlist, **Setup** shows the matched scanner setup type:

- `breakout`
- `bull_flag`
- `bear_flag`
- `oversold_bounce`

If nothing matched and no candidate exists, Setup shows **—**.

Live observation: every watchlist Setup cell was **—**.

### What appears in Entry

On the Stock monitor watchlist, **Entry** shows the candidate entry-stage status when a candidate exists. If there is no candidate, Entry shows **—**.

Live observation: every watchlist Entry cell was **—**.

The separate **Trader entry** page is a different tool. It does not fill the Stock monitor Entry column. It evaluates one symbol, default **TSLA**, with setup **orb** or **level**, on **5m** or **1m** completed candles.

Trader entry display statuses:

- **NOT_OPEN_YET**
- **RANGE_FORMING**
- **WAITING**
- **TRIGGERED**
- **EXPIRED**
- **NO_DATA**
- **DATA_UNAVAILABLE**
- **MARKET_CLOSED**

Contract statuses stored with the result: **waiting**, **triggered**, **expired**, **no-data**.

### When these fields remain empty

Stock monitor Setup and Entry stay empty when:

- the scanner found no match
- no candidate was created
- the worker has not produced a candidate hint for that symbol

That is the current live state.

### Which conditions generate an actual entry signal

A scanner match is not an entry signal.

For the paper pipeline, a bullish scanner match is handed to Trader-Entry as setup **orb**. Bearish matches stop because later stages are long-only. No scanner price is copied into the entry trigger.

Trader-Entry generates **TRIGGERED** only when:

- the NYSE cash session is open
- for **orb**, the 15-minute opening range is complete
- a completed 1-minute or 5-minute bar closes strictly above the range high, or above a custom level
- the bar close is at or after **09:45** New York and at or before **15:30** New York, unless an early close changes the cutoff
- optional volume confirmation passes, if a minimum volume multiple was set
- a wick above the level is not enough

If no completed close occurs by the cutoff, the status becomes **EXPIRED**.

Live Trader entry page observation, separate from the Stock monitor:

- Symbol **TSLA**, setup **orb**, interval **5m**
- Display **TRIGGERED**
- Opening range high **391.45**, low **386.25**
- Trigger time **11:05 AM**, trigger price **391.78**
- Reason: **the 11:00 bar closed above the range high**
- Late **true**
- Text: **Nothing was placed.**

That TSLA opening-range trigger is not a Stock monitor candidate, because the daily scanner found **NO_SETUP_FOUND**. The paper pipeline currently stops at the scanner.

---

## 7. Paper Trading Components

### Alpaca Paper account information

| Surface | Currently displayed? | Live observation |
| --- | --- | --- |
| Stocks page | The section exists, but account values are unavailable | Broker **PAPER_BROKER_NOT_CONFIGURED**. Equity/Cash/Buying power **UNAVAILABLE**. |
| Stock monitor | Account cash/equity/buying power are not shown on the page itself | The monitor API snapshot does contain account figures, but the UI only shows them inside a fully passing paper trade proposal. |
| Trader PaperBroker | Yes | Account status **ACTIVE**. Paper verified **true**. Cash **100000**. Buying power **200000**. Equity **100000**. Last successful synchronization **2026-12-23T05:55:27Z**. |
| Trader PaperValidation | Yes, when state exists | Live API: cash **100000**. |
| Trader PaperReadiness | Yes | Paper snapshot **2026-12-23T05:55:36Z**. Cash **100000**. Equity **100000**. Buying power **200000**. |
| Trader PaperBudget | Buying power only | Buying power **200000**. |

### Cash, equity, buying power

Displayed on PaperBroker, PaperReadiness, and PaperValidation. Not displayed on Stock monitor unless a proposal exists. Stocks page currently shows **UNAVAILABLE**.

Live PaperBroker: Cash **100000**, Equity **100000**, Buying power **200000**.

The Stock monitor API also recorded a newer account snapshot at **2026-12-23T16:35:56Z**: cash **100000**, equity **100000**, buying_power **200000**, positions **0**, open orders **0**, stale **false**. Those monitor-account numbers are stored, but the Stock monitor page does not print them while there is no proposal.

### Open positions and orders

- Stocks page: Positions **No rows.** Open paper orders **No rows.**
- PaperBroker: Open positions **None.** Open orders **None.** Filled, partial, and rejected orders **None.**
- PaperValidation API: no open positions or orders in the stored snapshot.

### Trader-Exit

The **Trader exit** page exists. Live API returned a stored TSLA plan. The Stock monitor Candidate alerts table has an **Exit** column, currently unused because there is no candidate.

### Trader-TimeMachine

The **Trader time machine** page exists. Live API returned **auth_rejected** and no result. Stocks page Time Machine shows **INSUFFICIENT_DATA**.

### Trader-Budget

There is no nav item named Trader-Budget. The paper allocation page is **Trader PaperBudget**. Live display: Configuration status **VALID**. Configured allocation **10000**. Remaining allocation **8000**. Maximum loss per trade **50**. Cash buffer **20%**. Buying power **200000**. Max daily loss **150**. Max concurrent positions **3**. Missing fields **None**. Blockers **None**.

Remaining 8000 is allocation 10000 minus the 20% cash buffer of 2000, with existing exposure 0.

### Trader-Risk

The **Trader risk** page exists. Live API: no assessment, because `trader/orders.json` is missing. PaperReadiness currently shows Risk **blocked** because the scanner did not pass.

### Paper Trade Proposal

The Stock monitor has a **Paper trade proposal** panel.

A proposal is built only when:

- candidate status is **READY_FOR_EXPLICIT_PAPER_AUTHORIZATION**
- PaperValidation verdict is **DRY_RUN_PASS**
- a prepared bracket exists

Proposal fields, when present: status, symbol, setup, entry trigger, quantity, estimated order value, stop loss, take profit, planned dollar risk, reward:risk, account reconciliation, cash, equity, buying power, TimeMachine, Risk, PaperValidation, expiry, data freshness, quote status.

Proposal TTL is 60 seconds. Status can be **READY_FOR_EXPLICIT_PAPER_AUTHORIZATION**, **BLOCKED**, or **EXPIRED**.

Live observation: **No fully passing paper trade proposal is available. A blocked or missing candidate is not promoted.**

### Paper trading readiness or approval status

- PaperReadiness verdict: **NO_CANDIDATE**
- Reason: **no scanner setup. Entry was not considered.**
- PaperValidation verdict: **BLOCK**
- Integration status: **failed**
- Submission enabled: **false**
- Order authorized: **false**
- Stocks pending approvals: **0**

`READY_FOR_EXPLICIT_PAPER_AUTHORIZATION` is implemented, but it is not showing live.

---

## 8. Missing or Incomplete Information

These items are not currently available on the dashboard, or are only available on another page.

**Not displayed on Stock monitor**

- Cash, equity, and buying power, unless a fully passing proposal exists
- Open positions and open orders
- PaperBroker last synchronization time
- PaperBudget remaining allocation
- PaperReadiness verdict
- Per-strategy rejection reasons in the watchlist itself; those reasons are in Scanner activity
- Bid, ask, and spread
- Previous close as its own column
- Company exchange as its own column

**Hidden on another page**

- Alpaca Paper account details are on PaperBroker, PaperValidation, and PaperReadiness, not on Stock monitor
- Opening-range entry details are on Trader entry, not on Stock monitor
- Exit plan is on Trader exit
- Budget limits are on PaperBudget and PaperReadiness
- The older TSLA Stocks page is separate from the 20-symbol Stock monitor

**Currently unavailable**

- Stocks page Alpaca Paper account: **PAPER_BROKER_NOT_CONFIGURED**
- Stocks page TSLA quote: **Alpaca returned HTTP 401.**
- Trader time machine: **auth_rejected**
- Trader risk: no `trader/orders.json`
- Trader PaperSim: no state file
- Decisions stored assessments: dashboard token required
- Overview DEMO collection: **DISCONNECTED**, last accepted candle from 5 December 2026
- Overview current EURUSD quote: **UNAVAILABLE**
- No valid paper trade proposal
- No Stock monitor candidate

**Incomplete or easy to misread**

- Watchlist **LIVE** can coexist with scanner **stale_quote** warnings
- Scanner uses yesterday's completed daily candle, **2026-12-22**, while Last uses today's IEX minute bar
- Trader entry can show TSLA **TRIGGERED** while Stock monitor shows **No setup found**
- PaperBroker and PaperReadiness account snapshots are from about **05:55Z**, while the monitor account snapshot is from the latest poll
- PaperReadiness pipeline marks later stages **blocked** with reason **skipped because scanner did not pass**

---

## 9. Actual Current Status

Backend was running. Dashboard `http://127.0.0.1:8787` responded. The Stock monitor worker was running under owner **dashboard**.

### Live observations

Taken from `/api/trader-market-monitor` at last success **2026-12-23T16:35:56Z**, New York time **2026-12-23 11:36:33**:

- Scanner result: **NO_SETUP_FOUND**
- Monitor status: **NO_SETUP_FOUND**
- Reason: **no genuine scanner setup. No candidate was manufactured.**
- Stocks scanned: **20**
- Symbols with candles: **20**
- Candidates: **0**
- Candidate history: **0**
- Market data freshness: daily scanner **fresh**; watchlist **LIVE 19** / **DELAYED 1**
- Latest completed daily candle: **2026-12-22T05:00:00.000Z**
- Session: **regular**, cash open **true**
- Worker: **running**, health **ok**, data_stale **false**
- Provider/feed: **alpaca_iex / iex**, credential source **paper**
- Account snapshot in the monitor API: cash **100000**, equity **100000**, buying power **200000**, positions **0**, open orders **0**, stale **false**, retrieved **2026-12-23T16:35:56Z**
- Pipeline status: no candidate, so Entry/Exit/TimeMachine/Budget/Risk were not run for a live monitor candidate
- Valid paper trade proposal: **none**
- Errors: **The latest quote is stale. Completed daily candles were still scanned.**
- Flags: ordersEnabled **false**, executionAvailable **false**, liveTrading **false**, orderAuthorized **false**, submissionEnabled **false**, submitted **false**

Other live page/API observations from the same inspection window:

- Trader scanner page: **NO_SETUP_FOUND**, 20/20, 0 setups, freshness **fresh**
- Trader entry page: TSLA **TRIGGERED** at 11:05 AM, trigger price **391.78**, late **true**, nothing placed
- PaperBroker page: ACTIVE paper account, cash 100000, equity 100000, buying power 200000, no positions, no orders, submission enabled **false**
- PaperReadiness page: **NO_CANDIDATE**
- PaperBudget page: **VALID**, allocation 10000, remaining 8000
- Stocks page: **PAPER_BROKER_NOT_CONFIGURED**, TSLA quote HTTP 401
- Overview: DEMO collection **DISCONNECTED**

### Source-code behavior, not currently live

These statuses are supported but were not the current monitor result:

- SETUPS_FOUND
- CANDIDATE_DETECTED
- CANDIDATE_WAITING
- CANDIDATE_BLOCKED
- READY_FOR_EXPLICIT_PAPER_AUTHORIZATION
- MARKET_CLOSED
- DATA_UNAVAILABLE
- Watchlist Setup detected / Waiting for completed candle / Data unavailable
- A populated paper trade proposal

### Test fixtures

The Stock monitor and Trader scanner pages show **Fixture data is test data. It is not live market data.** when the provider is fixture. Live observation: `live_evaluation` **true**, provider **alpaca_iex**. The current display is live IEX data, not a fixture.

---

## 10. Recommended Dashboard Improvements

These recommendations follow the existing implementation. They do not require enabling orders.

1. Put a compact Alpaca Paper account strip on Stock monitor: cash, equity, buying power, positions, open orders, snapshot time, and stale flag. The monitor API already stores these values.
2. Show PaperReadiness verdict, PaperValidation verdict, and PaperBudget remaining allocation on Stock monitor, so a first paper-trade review does not require opening four other pages.
3. Show all four strategy rejection reasons for the selected symbol, not only the first stored watchlist reason.
4. Separate the 15-second scanner quote warning from watchlist LIVE/DELAYED/STALE, so a LIVE row is not sitting under a stale-quote error without explanation.
5. Label scanner results as **completed daily candle** and Last as **IEX minute bar**, because those are different data.
6. If Trader entry TRIGGERED is shown anywhere near Stock monitor, label it as an independent opening-range check, not as a scanner candidate.
7. Repair or clearly disable the older Stocks page path that currently shows **PAPER_BROKER_NOT_CONFIGURED** and HTTP 401, because it contradicts the working PaperBroker page.
8. Show whether Trader time machine failed because of **auth_rejected**, and keep that failure visible on the paper-review path.
9. When a candidate appears, keep the existing proposal panel, and also show quantity, stop, target, planned risk, and proposal expiry without requiring a click through Candidate alerts.
10. Add a first-paper-trade checklist on Stock monitor: market data fresh, scanner candidate, entry triggered, exit plan, TimeMachine, budget, risk, PaperValidation, proposal present, submission still disabled.
11. Keep order buttons absent. The current pages already say they cannot approve, submit, execute, cancel, or modify an order.

---

## 11. Safety Confirmation

This inspection did not change any code, settings, credentials, risk limits, authorization flags, or trading state.

No order was submitted, modified, or cancelled.

The dashboard was opened and read-only GET APIs were called. The collector was not resumed. No environment variable was edited. No paper or live order endpoint was used.

Observed safety flags remained:

- ordersEnabled **false**
- executionAvailable **false**
- liveTrading **false**
- orderAuthorized **false**
- submissionEnabled **false**
- submitted **false**

The only project file written for this task is this report: `TRADEXA_CURRENT_DASHBOARD_AUDIT.md`.
