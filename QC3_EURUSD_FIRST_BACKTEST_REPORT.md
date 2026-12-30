# QC3 — EUR/USD First QuantConnect Research and Backtest

Date: 2026-12-19
Repository: `E:\Tradexa-main`

Reports read first:

- `QUANTCONNECT_QC0_ARCHITECTURE_REPORT.md`
- `QC1_LEGACY_PROVIDER_INTEGRITY_REPORT.md`
- `QC1_1_TARGETED_HARDENING_REPORT.md`
- `QC2_QUANTCONNECT_FOUNDATION_REPORT.md`

QC3 implemented one isolated EUR/USD EMA 20/50 baseline under `quantconnect/forex/`. It did not run a QuantConnect LEAN backtest. No profitability result is claimed.

## 1. Environment readiness

| Check | Observation |
| --- | --- |
| Python | 3.11.9 |
| pip | 24.0 |
| Docker CLI | 29.9.2 |
| Docker Desktop executable | present |
| Docker engine | not running. `docker info` failed on `npipe:////./pipe/dockerDesktopLinuxEngine` |
| WSL `docker-desktop` | Stopped, version 2 |
| `lean` CLI | not installed |
| `~/.lean/credentials` | absent |
| QuantConnect user/API environment variables | unset |
| QuantConnect organization login | not performed |
| LEAN install, Docker start, data download, purchase | none |

Official CLI documentation still states: "To use the CLI, you must be a member in an organization on a paid tier." Local `lean backtest` also needs Docker and local data.

Account and organization requirements, verified from current QuantConnect pages:

- Every QuantConnect account starts with a personal organization on the Free tier.
- Free tier includes one cloud backtest node, one research node, minute-to-daily data, and unlimited cloud backtesting, with log and project limits.
- Free tier does not include LEAN CLI local coding.
- Researcher seat is listed at $10/month or $100/year. The Researcher Pack card is listed at $84/month. QC3 did not buy either.
- Paid organization membership is required for official CLI use.

Fastest currently available legitimate EUR/USD historical backtest path:

1. A human creates or logs into a QuantConnect account.
2. The Free cloud organization is used. No paid CLI tier is required for that cloud path.
3. The QC3 algorithm in `quantconnect/forex/main.py` is pasted or uploaded to a cloud project.
4. Cloud FOREX Data by OANDA is used for the backtest. Official dataset pages describe that cloud access as free.
5. In-sample and out-of-sample runs are executed separately.

That path was not available in this session because no QuantConnect account session or API credentials exist on this machine. QC3 did not create an account, log in, or start a paid service.

Local LEAN is slower and currently blocked: CLI missing, Docker engine down, paid CLI tier required, and no licensed local OANDA Forex files present.

A source build of open-source LEAN would still need local historical data. QC3 did not clone or build LEAN.

## 2. Historical data availability and cost

QuantConnect FOREX Data by OANDA, from official dataset pages:

| Property | Documented value |
| --- | --- |
| Source | QuantConnect processing of OANDA raw ticks |
| Coverage | 72 pairs, including EURUSD |
| Start | various dates from January 2007 |
| Resolutions | Tick, Second, Minute, Hour, Daily |
| Timezone | UTC |
| Market hours | Always open except Friday 5 PM EST to Sunday 5 PM EST |
| Quote sizes | Ask and bid sizes are not included |
| Cloud access | Documented as free for QuantConnect Cloud backtesting |
| Cloud live QuantConnect data provider | Documented as free; not used |

Local download cost, official CLI Forex page:

| Product | Cost |
| --- | --- |
| Hour file, one pair | 3 QCC = $0.03 USD |
| Daily file, one pair | 3 QCC = $0.03 USD |
| Minute file, one pair per trading day | 3 QCC = $0.03 USD |
| Second file, one pair per trading day | 3 QCC = $0.03 USD |
| Bulk historical download | $800 |
| Bulk daily updates | $200/year |

Local download also requires a paid organization and CLI access. QC3 did not purchase credits, subscriptions, or datasets.

Local QuantConnect OANDA Forex files were not found. `lean data generate` would produce synthetic data and was not used.

Existing Tradexa EUR/USD history is a different dataset and was not used as a substitute QuantConnect backtest:

| Store | Role | QC3 use |
| --- | --- | --- |
| Dukascopy native CSV `services/dukascopy-downloader/output/EURUSD_native_timeframes_3y` | Tradexa historical analysis. H1 integrity report: 26,305 rows, first UTC `2023-11-16 06:00:00`, last UTC `2026-11-16 06:00:00` | Not loaded. Not mixed with QuantConnect data |
| JForex DEMO `output/demo-signal-candles/eurusd-bid.jsonl` | DEMO collection ledger | Not read for research results |
| OANDA Practice `output/oanda-practice-candles/` | Separate Practice ledger | Not read for research results |

Cloud access being documented as free does not make local ownership free. QC3 did not assume either product was already licensed on this machine.

## 3. Strategy specification

One baseline only. The other four Tradexa Forex strategies were not copied.

| Item | Specification |
| --- | --- |
| Model | `qc3.eurusd.ema20_50` version `1.0.0` |
| Symbol | EURUSD only |
| Timeframe | H1 completed bars |
| Rule | Buy/long when EMA 20 crosses above EMA 50. Sell/short when EMA 20 crosses below EMA 50. Hold between crosses |
| Cross definition | Previous fast-slow `<= 0` and current `> 0` is bullish. Previous `>= 0` and current `< 0` is bearish |
| Warmup | 50 hourly bars. No trade while warming up |
| Look-ahead control | Indicators update on completed hourly QuoteBars. Previous EMA values come from the prior completed bar |
| Live mode | Algorithm raises if `live_mode` is true |
| Broker connection | None. `OandaBrokerage` is a backtest reality model only |
| Starting cash | 10,000 USD |
| Target weight | +10% after a bullish cross, -10% after a bearish cross |
| Spread | Intended to come from OANDA QuoteBar bid/ask when real QC data is used |
| Fees | OANDA brokerage model default is 0 because the dataset is spread-priced |
| Slippage | Fixed 0.2 pip added by `FixedPipSlippageModel`. Default OANDA model slippage is null |
| Fill | OANDA model immediate fill on the completed signal bar |
| Stops/targets | None in this baseline |
| Parameters | Frozen at 20/50. No optimizer |

Files:

- `quantconnect/forex/main.py`
- `quantconnect/forex/ema_crossover.py`
- `quantconnect/forex/config.json`
- `quantconnect/forex/ASSUMPTIONS.md`
- `quantconnect/forex/test_ema_crossover.py`

Local helper checks passed. Those checks prove crossover bookkeeping only. They are not a market backtest.

This baseline is intentionally simpler than Tradexa `EMA_CROSSOVER`. Tradexa fills the next candle open and applies configured stop and target distances. A later comparison must not treat the two rule sets as identical.

## 4. Backtest results or exact blockers

No chronological QuantConnect LEAN backtest was run. No equity curve, trade list, win rate, profit factor, expectancy, drawdown, or transaction-cost total is reported.

Exact blockers:

1. LEAN CLI is not installed (`lean` is not recognized).
2. Docker engine is not running, so local LEAN containers cannot start.
3. Official LEAN CLI requires membership in a paid QuantConnect organization. This machine has no such login.
4. No QuantConnect account credentials or `~/.lean/credentials` file are present, so the Free cloud backtest path also cannot be executed from this session.
5. No licensed local QuantConnect OANDA Forex dataset is present.
6. Local data download would consume paid QuantConnect Credits or a bulk subscription. QC3 was not authorized to purchase.
7. QC3 did not start Docker, install LEAN CLI, create a QuantConnect account, or log in.

QC3 did not substitute Dukascopy, JForex, OANDA Practice, fixture, or synthetic candles and then label the output as a QuantConnect result.

## 5. Out-of-sample validation

Out-of-sample validation was not run.

Planned chronological split, frozen before any result exists:

| Window | Dates | Purpose |
| --- | --- | --- |
| In-sample | 2023-11-16 through 2025-11-15 | First observation window only |
| Out-of-sample | 2025-11-16 through 2026-11-16 | Held-out chronological check |
| Full | 2023-11-16 through 2026-11-16 | Combined reporting after the split runs |

`config.json` defaults `period` to `in_sample`. A later run must execute in-sample and out-of-sample as separate backtests with the same frozen 20/50 parameters.

Until those runs exist:

- Sample size is unknown.
- Overfitting cannot be measured.
- No in-sample result may be described as validated.

## 6. Risk and limitations

- No QuantConnect performance evidence exists yet.
- Helper tests are not historical evidence.
- Fixture JSON under `quantconnect/contracts/fixtures/` is contract data, not market data.
- QuantConnect OANDA history, Dukascopy native CSV, JForex DEMO candles, and OANDA Practice ledgers are different sources. Mixing them would invalidate a comparison.
- QuantConnect hourly bars and Dukascopy native H1 bars can differ in timestamp alignment, bid/ask construction, and weekend handling.
- Immediate fill on the signal bar is more optimistic than Tradexa next-open fill.
- The 10% target weight is not Tradexa 1% risk sizing with a 30 pip stop.
- OANDA brokerage model allows up to 50x leverage and uses zero modeled commission. That is a simulation assumption, not a Tradexa risk approval.
- Fixed 0.2 pip slippage is an assumption chosen to resemble the Tradexa default slippage input. It is not a measured OANDA fill study.
- EMA 20/50 is a published benchmark, not a discovered edge. A later positive result would still need costs, sample size, and out-of-sample review.
- Free cloud logs are size-limited. Trade-level export may need a paid tier or local LEAN later.
- QC3 did not modify existing Forex or Stock source, `activeProvider`, cutover, execution flags, databases, or candle ledgers.
- Unrelated dirty working-tree files were left as they were.

Safety verification after QC3:

| Gate | Observation |
| --- | --- |
| `activeProvider` | `jforex` |
| `cutover` | `not_approved` |
| `PRACTICE_ORDER_NETWORK_ENABLED` | `false` |
| `STOCK_PAPER_ORDER_SUBMISSION_ENABLED` | `false` |
| `STOCK_BROKER_EXECUTION_ENABLED` | `false` |
| `ordersEnabled` / `executionAvailable` / `manualDemoExecutionEnabled` / `liveTradingEnabled` | remain false in inspected modules |
| Critical hashes | unchanged versus QC0/QC1.1/QC2 |
| QC contract tests | 7/7 passed |
| Broker connection | none |
| Order submission | none |
| Collector start | none |
| Purchase | none |

## 7. Next minimum steps toward OANDA Practice readiness

OANDA Practice readiness is still a later, separately authorized step. QC3 does not approve cutover or execution.

Minimum sequence:

1. Human review of this blocked QC3 report.
2. Human decision on the research path: Free QuantConnect Cloud account, or paid CLI plus licensed local data. No purchase without approval.
3. Run the frozen EMA 20/50 baseline on QuantConnect OANDA EURUSD H1 history for the in-sample window, then the out-of-sample window.
4. Record trade count, win rate, profit factor, expectancy, maximum drawdown, average win/loss, and costs from those real runs only.
5. If a Tradexa comparison is requested, rerun Tradexa `EMA_CROSSOVER` on Dukascopy native H1 for the same calendar window, and keep the two result tables separate. Align timeframe, UTC timestamps, costs, fill rule, and sizing explicitly. Do not merge the candle files.
6. Only after a reviewed historical result, consider a later OANDA Practice read-only comparison. That still requires `OANDA_MARKET_DATA_ENABLED`, existing fail-closed readiness, and no execution.
7. OANDA Practice order readiness remains closed: cutover `not_approved`, `PRACTICE_ORDER_NETWORK_ENABLED = false`, `signalEligible` false, and manual approval gates unchanged.

## 8. Final verdict

**BLOCKED**

The isolated EUR/USD baseline exists. A real QuantConnect historical backtest could not run because LEAN CLI is absent, Docker engine is down, no QuantConnect login is present, and no licensed local OANDA Forex dataset is available. Results were not fabricated.

QC3 stops here and waits for review.
