# QuantConnect Cloud run steps

These steps run the existing EUR/USD EMA 20/50 baseline on QuantConnect Cloud.
They do not use local LEAN, local dataset downloads, or Tradexa candles.

Do not paste passwords, API tokens, or broker credentials into this repository or into the algorithm files.

## Files to upload

Upload only:

- `main.py`
- `ema_crossover.py`

Do not upload:

- `config.json` — LEAN CLI file; Cloud ignores it
- `test_ema_crossover.py` — local helper checks
- `README.md`, `ASSUMPTIONS.md`, `CLOUD.md` — Cloud IDE project files are `.py`, `.ipynb`, `.html`, `.css`, and `.cs`

Keep the default Cloud `research.ipynb` if the new project creates one. Do not click Deploy Live.

## Required project parameter

In the Project panel, add:

- name: `period`
- value: `in_sample`

After the in-sample backtest finishes, change the value to `out_of_sample` and run a second backtest. Keep EMA 20/50 unchanged.

If the parameter is missing, the algorithm defaults to `in_sample`.

## Holdout check

After login, open Organization > Home and inspect Backtesting Out of Sample Period.

Cloud backtests stop at the start of that holdout. If a holdout would cut the planned end date `2026-11-16`, the organization manager can choose No Holdout Period. That setting is not a purchase.

## Safety

- Historical backtest only
- Live mode is refused in `initialize`
- Do not deploy paper or live
- Do not connect OANDA, JForex, or any broker
