# QuantConnect research foundation

This directory is an isolated research tree for QuantConnect LEAN. It is not part of the existing Tradexa Forex or Stock runtime.

Existing Node.js systems remain authoritative:

- Forex collection, DEMO candles, Dukascopy history, OANDA Practice reads, risk, dashboard, and Telegram stay in `src/`.
- Stock scanning, IEX data, paper-broker reads, and stock risk stay in `src/stocks/`.
- `activeProvider` remains `jforex`.
- OANDA cutover remains `not_approved`.
- Execution flags remain false.

LEAN is not installed in this repository. Docker was not started for QC2. LEAN CLI was not installed. No QuantConnect organization login was performed. No historical dataset was downloaded.

QC3 added an isolated EUR/USD EMA 20/50 baseline under `forex/`. QC3 did not install LEAN, start Docker, log in to QuantConnect, download data, or run a backtest.

QC3.1 documented the Free-tier QuantConnect Cloud path and the exact files to upload. QC3.1 did not log in, purchase, or run a cloud backtest.

## Directory layout

```
quantconnect/
  README.md
  tsconfig.json
  forex/          Forex research only
  stocks/         Stock research only
  shared/         Shared research notes and helpers
  contracts/      Versioned JSON signal contract and fixtures
  validation/     Isolated contract validation
  models/         Future versioned model artifacts
  exports/        Future JSON signal exports
  tests/          Contract and isolation tests
```

Forex research must not write stock fixtures or stock exports. Stock research must not write Forex fixtures or Forex exports. Shared code may validate contracts. It must not import `src/` Forex or Stock modules.

## Forex and Stock separation

| Area | Forex research | Stock research |
| --- | --- | --- |
| Directory | `quantconnect/forex/` | `quantconnect/stocks/` |
| Asset class | `forex` | `us_equity` |
| Symbols in v1 | `EURUSD`, `GBPUSD`, `USDJPY`, `AUDUSD`, `USDCHF`, `USDCAD` | `TSLA` |
| Timeframes in v1 | `M1`, `M5`, `M15`, `M30`, `H1`, `H4`, `D1` | `1m`, `5m`, `1d` |
| Current Tradexa authority | JForex DEMO, Dukascopy history, OANDA Practice reads | Alpaca IEX, `data/tradexa-stocks.db` |

A later LEAN study may use QuantConnect or brokerage data, but the export must label `data_source`. It must not relabel OANDA candles as JForex, or SIP/consolidated equity data as IEX.

## Python 3.11 and Jupyter

Official LEAN documentation supports algorithms in Python 3.11 or C#. Local CLI engine commands run inside Docker and use the QuantConnect image environment. A local source build of LEAN is a separate path and needs the documented Python 3.11 runtime.

The Research Environment is Jupyter. Python research uses `QuantBook`. Event-driven backtest features such as `OnData` are not available in research. Official guidance is to test a hypothesis in research, then verify it with a backtest.

QC2 did not create algorithms, notebooks, or trained models. QC3 added one historical EUR/USD baseline algorithm under `forex/`. That algorithm is research-only and has not been backtested on this machine.

## JSON export

A later research or backtest job may write one JSON object per signal into `quantconnect/exports/`. The object must satisfy `tradexa.qc.signal.v1`.

Rules:

- `signal` is `BUY`, `SELL`, or `WAIT`.
- `execution_authorized` is always `false`.
- Confidence is omitted unless it is calibrated and validated.
- Invalid files are rejected. They are not repaired.

A `BUY` or `SELL` label is research output. It does not authorize an OANDA, Alpaca, JForex, or LEAN order.

## Future Node.js ingestion

A later Node.js reader can:

1. Read JSON files from `quantconnect/exports/`.
2. Call the isolated validator in `quantconnect/validation/`.
3. Reject unknown contract versions, bad timestamps, mismatched asset class and timeframe, missing model version, missing data source, and any `execution_authorized` value other than `false`.
4. Store accepted records as research observations with `model_id` and `model_version`.

That reader must not import or edit Forex strategies in `src/backtest/strategies.ts` or Stock setups in `src/stocks/scanner/`. Existing risk managers remain the only Tradexa risk gates. QC2 does not add that ingestion reader to `src/`.

## What is still required before backtesting

Do not treat these as already available or free:

- LEAN CLI currently requires membership in a QuantConnect organization on a paid tier.
- Local `lean backtest` and `lean research` require Docker.
- Windows Docker needs a 64-bit OS, virtualization, and sufficient disk.
- Local historical data must already exist or be licensed. Cloud dataset access is not the same as a local download.
- Dataset Market downloads are charged in QuantConnect Credits.
- Brokerage data providers require that brokerage's own credentials and terms.
- This machine had Python 3.11 and a Docker CLI during QC0, but the Docker engine was not running and `lean` was not installed. QC2 did not re-install or start those tools.

QC2 does not install Docker, LEAN CLI, Python packages, or market data.

## Safety

- No broker connection.
- No order submission.
- No collector start.
- No automatic execution pipeline.
- No LEAN live deployment configuration.
- Broker credentials must not be copied into this tree.
