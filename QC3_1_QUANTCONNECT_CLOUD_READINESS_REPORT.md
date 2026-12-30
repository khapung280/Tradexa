# QC3.1 — QuantConnect Cloud Backtest Readiness

Date: 2026-12-19
Repository: `E:\Tradexa-main`

Reports read first:

- `QC3_EURUSD_FIRST_BACKTEST_REPORT.md`
- `QC2_QUANTCONNECT_FOUNDATION_REPORT.md`

QC3.1 inspected official QuantConnect Cloud documentation and prepared the existing EUR/USD EMA 20/50 baseline for Cloud upload. It did not sign in, purchase, install local LEAN, download datasets, connect a broker, or run a backtest.

## 1. Free-tier eligibility

Official QuantConnect pages currently document a no-purchase Cloud path:

| Item | Official observation |
| --- | --- |
| Account start | Every account starts with a personal organization on the Free tier |
| Free price | `$0/month` |
| Cloud backtesting | Free tier includes one free backtest node |
| Free data | Minute, hour, and daily resolutions. Tick and second require a paid tier |
| Asset classes | Free plan includes Forex |
| Local CLI | Not included on Free. Not required for Cloud web IDE backtests |
| API access | Not included on Free. The first Cloud run must use the web IDE |
| Live trading nodes | Free tier limit is 0 |
| Paper trading | Not included on Free |

The first organization includes one free B-MICRO backtesting node. Official resource documentation states that this node adds a 20-second launch delay and caps usage at 200 backtests per day.

Signup is documented at `https://www.quantconnect.com/signup` with email verification. QC3.1 did not create an account. Official pricing and signup pages inspected here do not list a required subscription purchase for Free Cloud backtesting. Some public forum posts describe later credit-card identity checks. That was not observed in this session. If the signed-in account is asked to buy a plan, credits, or data before the backtest can run, stop and do not pay.

## 2. OANDA Forex data availability

The baseline uses QuantConnect FOREX Data by OANDA through `add_forex("EURUSD", Resolution.HOUR, Market.OANDA)`.

| Property | Documented value |
| --- | --- |
| Source | QuantConnect processing of OANDA raw ticks |
| EURUSD | Listed |
| Pair count | Dataset listing says 71 pairs; writing-algorithms page says 72. EURUSD is on both lists |
| Start | Various dates from January 2007 |
| Cloud resolutions usable on Free | Minute, hour, daily |
| Timezone | UTC |
| Market hours | Always open except Friday 5 PM EST to Sunday 5 PM EST |
| Cloud access | Dataset listing: Cloud Access is Free |
| Local download | Paid. Not used |

Hour resolution is enough for this H1 baseline and is inside the Free minute-to-daily range. Cloud hour history is documented as all available history for the QuantConnect Forex data provider.

QC3.1 did not replace this source with JForex, Dukascopy, or existing OANDA Practice candles.

## 3. Cloud compatibility

The existing baseline is Cloud-compatible after the QC3.1 upload notes and one parameter default change.

| Check | Result |
| --- | --- |
| Entry file | `main.py` subclasses `QCAlgorithm` |
| Required import | `from AlgorithmImports import *` |
| Helper module | `ema_crossover.py` can be imported if uploaded beside `main.py` |
| File size | `main.py` 3,620 bytes; `ema_crossover.py` 2,111 bytes. Free limit is 32 KB per file |
| File count | Two algorithm files. Free limit is 25 files per project |
| Resolution | Hour is allowed on Free |
| Completed bars | Hourly `on_data` still uses completed QuoteBars and stored previous EMA values |
| Live refusal | `initialize` still raises if `self.live_mode` is true |
| Custom slippage | Plain class with `get_slippage_approximation`, matching official Python examples |
| `config.json` | LEAN CLI only. Cloud IDE supported types are `.py`, `.ipynb`, `.html`, `.css`, `.cs` |
| Parameters | Cloud uses Project panel parameters. Algorithm now calls `get_parameter("period", "in_sample")` |

QC3.1 changes inside `quantconnect/forex/`:

- `main.py` now defaults `period` to `in_sample` when the Cloud parameter is absent
- `CLOUD.md` lists the exact upload and run steps
- README and assumptions note that Cloud ignores `config.json`

Completed-bar logic, historical-only behavior, and live-mode refusal were preserved. No Tradexa `src/` module was edited.

Cloud restrictions that still apply after a successful login:

- One concurrent Free backtest node
- 20-second B-MICRO launch delay
- 200 backtests per day
- 10 KB log limit per backtest
- 10,000 orders per backtest
- 12 hour maximum runtime
- Backtests stop at the organization holdout date if one is set
- Free tier cannot deploy live

Official documentation says organization managers can set a holdout or choose No Holdout Period. The inspected official pages do not publish a numeric default holdout length. After login, check Organization > Home before the out-of-sample run. If a holdout would cut `2026-11-16`, the personal Free organization manager can choose No Holdout Period. That is not a purchase.

## 4. Required user login steps

QC3.1 did not request, store, or use passwords, API keys, or browser credentials. A human must do the following:

1. Open `https://www.quantconnect.com/login`. If no account exists, open `https://www.quantconnect.com/signup`, complete email verification, and do not buy a plan.
2. Stay on the personal Free organization. Do not upgrade.
3. Open Organization > Home and inspect Backtesting Out of Sample Period. If needed for the planned `2026-11-16` end date, choose No Holdout Period.
4. Open Projects and click Create New Algorithm. Choose Python if asked.
5. Replace the template `main.py` with `quantconnect/forex/main.py`.
6. Add a new file `ema_crossover.py` and paste `quantconnect/forex/ema_crossover.py`.
7. In the Project panel, add parameter `period` with value `in_sample`.
8. Do not add broker credentials. Do not click Deploy Live.
9. Click Build, then Backtest. Wait through the documented 20-second Free launch delay.
10. After the in-sample result page appears, set `period` to `out_of_sample` and run a second backtest.

Do not upload `config.json`, tests, or markdown files. Keep the Cloud template `research.ipynb` if it is created automatically.

## 5. Restrictions and costs

No-purchase Cloud path:

- Free organization
- Cloud OANDA Forex data
- Web IDE backtest
- No local LEAN
- No local dataset download
- No QCC spend

Not included and not required for this first Cloud backtest:

- Paid Researcher or higher tier
- LEAN CLI
- Local OANDA Forex files
- API automation from this machine
- Live or paper deployment

Costs that remain paid and unused:

| Product | Cost |
| --- | --- |
| Researcher Pack card | `$84/month` listed |
| Researcher seat | `$10/month` listed |
| Local hour EURUSD file | 3 QCC = `$0.03` |
| Bulk Forex download | `$800` plus `$200/year` updates |

QC3.1 purchased nothing.

## 6. Exact next action to run the first real backtest

The next action is a human Cloud login and one in-sample backtest:

1. Sign in to QuantConnect Cloud on the Free organization.
2. Confirm the holdout setting will not truncate `2025-11-15` for the first run.
3. Create a Python project.
4. Upload `main.py` and `ema_crossover.py`.
5. Set `period=in_sample`.
6. Click Backtest.
7. Save the Cloud result page. Do not treat it as validated until the separate out-of-sample run is also complete.

QC3.1 stops here. No Cloud backtest was executed in this session because no QuantConnect login was performed and credentials were not requested.

## Safety

| Gate | Observation |
| --- | --- |
| `activeProvider` | `jforex` |
| `cutover` | `not_approved` |
| `PRACTICE_ORDER_NETWORK_ENABLED` | `false` |
| Stock paper/broker execution flags | `false` |
| Broker connection | none |
| Order submission | none |
| Local LEAN install | none |
| Dataset download | none |
| Purchase | none |
| Existing Forex/Stock `src/` edits | none |

## Final status

**READY FOR USER CLOUD LOGIN**

Official documentation supports a Free-tier EUR/USD Cloud backtest on QuantConnect OANDA Forex hour data. The baseline is prepared for that upload. The first real result still requires the user to sign in and click Backtest. No performance result is claimed.
