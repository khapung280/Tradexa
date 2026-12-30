# Forex research

This directory is reserved for isolated Forex research.

Allowed v1 contract values:

- `asset_class`: `forex`
- symbols: `EURUSD`, `GBPUSD`, `USDJPY`, `AUDUSD`, `USDCHF`, `USDCAD`
- timeframes: `M1`, `M5`, `M15`, `M30`, `H1`, `H4`, `D1`

Do not place stock research here. Do not import `src/` Forex strategy modules. Do not write JForex, Dukascopy, or OANDA ledgers from this tree.

## QC3 baseline

QC3 adds one historical EUR/USD baseline:

- `main.py` — LEAN algorithm, EMA 20/50 crossover, completed hourly bars
- `ema_crossover.py` — isolated crossover helper
- `config.json` — research parameters only
- `ASSUMPTIONS.md` — costs, windows, and limitations
- `test_ema_crossover.py` — local helper checks that do not need LEAN

The algorithm refuses `live_mode`. It does not contain broker credentials. A research `BUY` or `SELL` inside LEAN is a simulated backtest holding change. It does not authorize Tradexa execution.

QC3 could not run a real LEAN backtest on this machine. See `QC3_EURUSD_FIRST_BACKTEST_REPORT.md`.

QC3.1 prepared this baseline for QuantConnect Cloud. Upload `main.py` and `ema_crossover.py` only. Follow `CLOUD.md`. Cloud access still requires a human QuantConnect login. No cloud backtest was run in QC3.1.
