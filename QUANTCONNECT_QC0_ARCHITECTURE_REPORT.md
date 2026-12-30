# QUANTCONNECT QC0 — Read-Only Architecture and Compatibility Audit

Date: 2026-12-19
Repository: `E:\Tradexa-main`
Branch: `main`

QC0 is an architecture and compatibility audit. It does not implement trading strategies, download historical data, install LEAN CLI, or connect a brokerage. Phase QC1 and later research work were not started.

Existing Node.js + TypeScript Forex and Stock systems remain the execution and monitoring systems. QuantConnect LEAN is proposed as a separate research and signal-generation engine whose outputs can later be ingested read-only.

## 1. Official LEAN findings

Sources reviewed:

- https://www.quantconnect.com/docs/v2/lean-engine/getting-started
- https://www.quantconnect.com/docs/v2/research-environment/key-concepts/research-engine
- https://www.quantconnect.com/docs/v2/lean-cli
- https://www.quantconnect.com/docs/v2/lean-cli/key-concepts/getting-started
- https://www.quantconnect.com/docs/v2/lean-cli/installation/installing-lean-cli
- https://www.quantconnect.com/docs/v2/lean-cli/datasets/brokerages
- https://www.quantconnect.com/docs/v2/research-environment/machine-learning/key-concepts
- https://github.com/QuantConnect/Lean
- https://github.com/QuantConnect/Lean/blob/master/LICENSE
- https://github.com/QuantConnect/Lean/blob/master/Algorithm.Python/readme.md

### Python 3.11 algorithm support

Verified. Official LEAN documentation states that algorithms may be written in Python 3.11 or C#. The LEAN Python installation guide specifies Python 3.11.11 for a local engine build, with `PYTHONNET_PYDLL`, pandas 2.2.3, and wrapt 1.16.0.

LEAN CLI itself requires Python `>= 3.9` and currently lists 3.9 through 3.14. Local CLI backtests run inside the official Docker image, which already contains the QuantConnect Python environment. A local source build of LEAN is a separate path and needs the documented Python 3.11 runtime.

This machine has Python 3.11.9 and pip 24.0. That is sufficient for later CLI installation. It is not the exact 3.11.11 patch named in the source-build guide.

### Research environment

Verified. The Research Environment is a Jupyter notebook environment. Python and C# are supported. Research uses `QuantBook`, which wraps `QCAlgorithm` and adds history helpers. Event-driven backtest features such as universe selection and `OnData` are not available in research. Official guidance is to test a hypothesis in research first, then verify it with a backtest.

Local research is started with `lean research` and also runs in Docker.

### Historical backtesting

Verified. LEAN is an event-driven backtesting and live-trading engine. Local backtests are started with `lean backtest` and require the algorithm's data to already be present on disk, or to be supplied by a configured historical data provider. `lean data generate` can create synthetic test data. Synthetic data is not market history.

### Machine-learning compatibility

Verified. Official research documentation lists Keras, TensorFlow, Scikit-Learn, hmmlearn, gplearn, PyTorch, Stable Baselines, tslearn, and XGBoost. The documented workflow is to train in research, save the model, and load it later in a backtest. QC0 does not train or save any model.

### Local LEAN CLI requirements

Verified from official CLI documentation:

- `pip install lean`
- Docker is required for local engine commands
- Windows Docker requirements include a 64-bit processor, 4 GB RAM, Windows 10 version 1903 or later, hardware virtualization, and 60 GB disk
- `lean login` stores a QuantConnect user id and API token
- `lean init` creates an organization workspace and downloads sample data
- Official CLI pages state: "To use the CLI, you must be a member in an organization on a paid tier."

This machine has Docker CLI 29.9.2. The Docker engine was not running during this audit. The `lean` command is not installed. QC0 did not install LEAN CLI, start Docker, or log in to QuantConnect.

LEAN itself can also be cloned and built from source without the CLI. That path still needs .NET, and a local Python algorithm run needs the documented Python 3.11 setup. Source build does not remove the data-licensing requirement.

### Data providers

Verified. Local research and backtests need local data. Official sources are:

- Purchase and download from the QuantConnect Dataset Market
- Download from a supported brokerage or third-party provider
- Import custom data already owned by the user

QuantConnect Cloud access to some datasets, including OANDA Forex quote data, is documented as free for cloud backtesting. Local download of that same OANDA Forex data is documented at 3 QCC per file. Cloud access and local ownership are different products.

Alpaca can serve equity prices through Alpaca's Market Data API. Historical availability depends on the Alpaca data plan. Alpaca's free plan is not consolidated SIP data. Tradexa's stock system is locked to IEX. A later LEAN stock study must keep that feed distinction.

QC0 downloaded no market data.

### Brokerage integrations

Verified. LEAN CLI documents brokerage and data-provider support for Alpaca and OANDA, among others.

- Alpaca requires `--alpaca-environment`
- OANDA requires `--oanda-account-id`, `--oanda-access-token`, and `--oanda-environment` (`Practice` or `Trade`)

Those integrations can place orders if LEAN is deployed live. QC0 does not configure them. Broker credentials must stay in the existing Tradexa Node.js process and must not be copied into LEAN config, notebooks, or exported signal files.

Tradexa's current Forex execution provider remains JForex. OANDA cutover remains `not_approved`. LEAN brokerage support does not change that.

### Licensing and infrastructure

- LEAN engine license: Apache License 2.0
- LEAN CLI license: Apache License 2.0
- CLI use is additionally gated by a paid QuantConnect organization tier, according to current official CLI documentation
- Local engine runs need Docker
- Local historical data is not free by default
- Dataset Market downloads consume QuantConnect Credits
- Paid data, paid CLI access, and cloud compute must not be assumed free

## 2. Existing Tradexa baseline

There is no `src/forex/` directory. Forex code lives across `src/backtest/`, `src/market/`, `src/risk/`, `src/jforex/`, `src/oanda/`, `src/web/`, and `src/commands/`. Stock code lives under `src/stocks/`. QC0 did not modify those trees.

### Forex system and five strategies

The existing backtest catalog defines five strategies:

- `EMA_CROSSOVER`
- `EMA_TREND`
- `RSI`
- `MACD`
- `EMA_RSI`

Supported chart timeframes are `M1`, `M5`, `M15`, `M30`, `H1`, `H4`, and `D1`. The active collection provider remains JForex. Native historical analysis uses Dukascopy candles. OANDA Practice is a separate read path.

### Stock system and five setups

The existing TSLA scanner defines five setups:

- `opening_range_breakout`
- `breakout_20d`
- `bull_flag`
- `ma20_reclaim`
- `rsi_oversold_bounce`

Stock timeframes are `1m`, `5m`, and `1d`. The feed is locked to IEX. Volume is labeled `iex_only`.

### Databases

Present under `data/`:

- `tradexa.db` — Forex chat and application store
- `tradexa-demo.db` — DEMO collection and execution store
- `tradexa-stocks.db` — stock store, initialized earlier on 2026-12-19; genuine TSLA candles were not downloaded because Alpaca market-data credentials were unset
- `jforex-live/` — JForex live collection output

QC0 did not open these databases for writes.

### OANDA Practice integration

OANDA Practice REST origin is `https://api-fxpractice.oanda.com`. Practice market-data reads are GET-only. Order, trade, position, and live-host paths are rejected by the existing market-data adapter. `PRACTICE_ORDER_NETWORK_ENABLED` is `false`.

### Alpaca Paper integration

The stock paper adapter is GET-only against `https://paper-api.alpaca.markets`. `submitPaperOrder()` always returns `SUBMISSION_DISABLED` with `networkCalled: false`. `POST /v2/orders` is not allowlisted.

### Risk managers

Forex default limits:

- `maxRiskPercent`: 2
- `maxLots`: 2
- `maxDailyLoss`: 100

Stock risk limits remain user-supplied and unset. QC0 did not change either risk manager.

### Dashboard and Telegram

The dashboard remains a localhost / approved-Tailscale monitoring terminal. Pages include Overview, Markets, Decisions, Performance, Risk, Settings, Demo planning, Demo signal, OANDA readiness, and Stocks. Order POST routes return 403.

Telegram registers the existing Forex commands and the read-only stock monitoring commands. No QuantConnect command was added.

### Execution flags

Recorded as currently implemented:

| Flag | Value |
| --- | --- |
| `ordersEnabled` | `false` |
| `orderAuthorized` | `false` |
| `executionAvailable` | `false` |
| `liveTrading` / `liveTradingEnabled` | `false` |
| `signalEligible` | `false` |
| `signalAuthorized` | `false` |
| `manualDemoExecutionEnabled` | `false` |
| `activeProvider` | `jforex` |
| `cutover` | `not_approved` |
| `PRACTICE_ORDER_NETWORK_ENABLED` | `false` |
| `STOCK_PAPER_ORDER_SUBMISSION_ENABLED` | `false` |
| `STOCK_BROKER_EXECUTION_ENABLED` | `false` |

### Baseline hashes

SHA-256 of critical files at audit time:

| File | SHA-256 |
| --- | --- |
| `src/backtest/strategies.ts` | `54E224089E00A60E93D0FF0BFA1ED13C78AF023BE063DBF55051761D40F17123` |
| `src/risk/limits.ts` | `BC044D4454BAC3C7BAA7F1F2657B3BA747B2B3E976FB299F1CB462EB9EEE9A62` |
| `src/oanda/practiceOrder.ts` | `6AFA4CBE3D608286B3F63F8031800A43B75D6F7516B2AF019434EED6EEA57062` |
| `src/oanda/practiceExecution.ts` | `665D64E5AB481F8939F5C0DF4CCC7C26D7B21AA88EF157A7F9FFB54A52509F67` |
| `src/stocks/scanner/types.ts` | `834B3A205ED3771E198F5B4B4A7EF76ABBBFDDE1B19004DACD2C32F74EDA5125` |
| `src/stocks/scanner/scan.ts` | `8C9C623A85F43D797DA361F89F849B93DE35A207862D421C11A947F8B5A56F15` |
| `src/stocks/risk/manager.ts` | `D003C06A9EA3549D3C7C6E22314360BF9435A35EC96D7D4F3AC54F0823AEE06F` |
| `src/stocks/broker/alpaca/types.ts` | `2AC0ADB241D86303A75C19E204F602A2093A7E704AF0D7A7DCAB1297D4D118F1` |
| `src/stocks/broker/alpaca/submit.ts` | `E11F6160D8CD49B62C7A086F47E49156F775A53AA26DF539199A1DAFDC7B7D64` |
| `src/web/api.ts` | `F73C99E2A549A813C135DD7903E5D2B74D6FFD48201C53B9FE6CE50B14A9FFD2` |
| `src/web/server.ts` | `AC73504850EE4C59ED786C70603673FE4D5344897482A1D02E915490FF964F3B` |
| `src/commands/register.ts` | `3C5179AD5B759BF2B003858373C355B35C9220E339B2AEBB5E309A0D9B3A5F40` |
| `src/stocks/storage/store.ts` | `8347EB911F53B9466D3DB9F2A1FDC0342D4D41A0C62BB15C8B49D5052FA2376D` |

## 3. Proposed research structure

`quantconnect/` does not exist yet. QC0 proposes it and does not create strategy projects.

```
quantconnect/
  README.md
  lean.json.example
  forex/
    README.md
    research/
    algorithms/
  stocks/
    README.md
    research/
    algorithms/
  shared/
    README.md
    calendars/
    validation/
  ml/
    README.md
    models/
    training/
  validation/
    README.md
    reports/
  signals/
    README.md
    schema/
    export/
    inbox/
```

Rules for that tree:

- Forex research stays separate from stock research.
- Shared utilities hold calendars, schema validation, and export helpers only.
- ML models are versioned artifacts, not live traders.
- Historical validation reports stay beside the research that produced them.
- Signal export writes JSON only.
- No LEAN live-deploy configuration belongs in this tree during the research phases.
- Existing `src/` Forex and Stock modules stay unchanged.

## 4. Signal contract

Proposed versioned contract: `tradexa.qc.signal.v1`.

Required fields:

| Field | Rule |
| --- | --- |
| `schema_version` | Must be `tradexa.qc.signal.v1` |
| `symbol` | Tradexa symbol, for example `EURUSD` or `TSLA` |
| `asset_class` | `forex` or `us_equity` |
| `timeframe` | Existing Tradexa timeframe for that asset class |
| `signal` | `BUY`, `SELL`, or `WAIT` |
| `model_id` | Stable research model identifier |
| `model_version` | Immutable version string |
| `signal_timestamp` | UTC time the signal was produced |
| `data_timestamp` | UTC time of the last input bar or quote used |
| `feed` | Source feed, for example `jforex`, `dukascopy`, `oanda_practice`, `iex`, or `quantconnect` |
| `source` | Research producer, for example `lean_research` or `lean_backtest` |
| `confidence` | Present only when the model is calibrated; otherwise omitted |
| `evidence` | Structured reasons, sample size, and validation references |
| `validation_status` | `UNVALIDATED`, `INSUFFICIENT_DATA`, `INSUFFICIENT_EVIDENCE`, `NEGATIVE_HISTORICAL_RESULT`, `MIXED_HISTORICAL_RESULT`, or `POSITIVE_HISTORICAL_RESULT` |
| `execution_authorized` | Always `false` |

Additional required safety fields:

- `orders_enabled: false`
- `order_authorized: false`
- `live_trading: false`

A `BUY` or `SELL` value is a research label. It does not authorize a broker order. Node.js ingestion must reject any file whose `execution_authorized` is not exactly `false`.

Forex research may emit `BUY`, `SELL`, or `WAIT`. The current stock system is long-only at the setup layer; a later stock exporter should still use this contract and map a non-entry state to `WAIT` unless a separately approved stock short model exists.

## 5. Integration design

Initial path:

1. A LEAN research or backtest job writes one JSON file per signal into `quantconnect/signals/export/`.
2. A later Node.js reader copies or reads those files from a configured inbox.
3. The reader validates `tradexa.qc.signal.v1` and rejects unknown schema versions, missing timestamps, unsupported symbols, and any `execution_authorized` value other than `false`.
4. Accepted records are stored as research observations with `model_id` and `model_version`.
5. Dashboard and Telegram may later display those observations as research output.
6. Existing Forex and Stock risk managers remain the only Tradexa risk gates.
7. Existing execution flags remain false.

The first integration is file-based and pull-based. It is not a live signal bus, not a LEAN live deployment, and not an automatic order pipeline.

Model-version tracking:

- Every export includes `model_id` and `model_version`.
- A new training run increments `model_version`.
- Ingestion stores the version that produced the signal.
- A dashboard view must show the version and validation status beside the signal.

No Node.js ingestion code was added in QC0.

## 6. Feasibility

LEAN is technically compatible with Tradexa as a research engine:

- Python 3.11 algorithms are supported.
- Jupyter research and historical backtesting are supported.
- Common ML libraries are supported.
- Forex and US equity research are both possible.
- JSON export can cross the Python/Node boundary without sharing a process.

LEAN is not yet operational on this machine:

- LEAN CLI is not installed.
- Docker engine was not running.
- No paid QuantConnect organization membership was verified.
- No local LEAN dataset is present.
- Alpaca market-data credentials remain unset.
- Genuine TSLA history is still absent.

The safe first operating mode is local research and backtesting that writes unauthorized JSON signals. Live LEAN deployment is out of scope.

## 7. Dependencies

Later phases would need, and QC0 did not install:

- A decision on CLI versus source-built LEAN
- Paid QuantConnect organization membership if the official CLI path is used
- Docker engine running for CLI local backtests and research
- Python 3.11 and pip, already present
- Local historical data with a documented license
- A JSON schema validator in Node.js
- No broker credentials inside `quantconnect/`

## 8. Cost considerations

Do not treat these as free:

- LEAN CLI requires a paid QuantConnect organization tier, according to current official documentation.
- Local Dataset Market downloads are charged in QCC. OANDA Forex local files are listed at 3 QCC per file.
- Cloud dataset access can be free for QuantConnect Cloud backtests and still cost money to download for local use.
- Alpaca historical coverage depends on the Alpaca data plan. IEX and SIP are different feeds.
- Docker images and local disk for LEAN data are infrastructure costs.
- Third-party providers such as Polygon, Databento, or Theta Data have their own prices.

QC0 incurred none of these costs.

## 9. Data requirements

A later research phase would need data that matches Tradexa's existing conventions:

- Forex: completed candles, UTC timestamps, explicit source, no invented bars. Current Tradexa Forex research uses JForex/Dukascopy history and optional OANDA Practice reads. LEAN Forex data from OANDA or QuantConnect is a different source and must be labeled as such.
- Stocks: TSLA, IEX feed, `iex_only` volume, completed candles only, NYSE session calendar. LEAN equity data must not be relabeled as IEX unless it actually is IEX.
- Research outputs must carry `data_timestamp` and `feed`.
- QC0 downloaded nothing.

## 10. Risks

- Treating a LEAN `BUY`/`SELL` export as an executable order.
- Copying OANDA or Alpaca credentials into LEAN config, where `lean live deploy` could trade.
- Mixing OANDA Forex prices with JForex/Dukascopy history without labeling the source.
- Mixing SIP or consolidated equity data with Tradexa's IEX-only stock path.
- Assuming QuantConnect Cloud data access means local data is free.
- Assuming LEAN CLI is free because LEAN source is Apache 2.0.
- Lookahead or unpurged ML training if research notebooks are later converted carelessly.
- Changing existing Forex or Stock strategies to match a LEAN prototype.
- Starting Dockerized LEAN live mode by following generic LEAN tutorials.

## 11. Safety confirmation

- OANDA orders were not enabled.
- Alpaca orders were not enabled.
- No live brokerage account was connected.
- No broker credentials were exposed to QuantConnect.
- Existing risk limits were not changed.
- Existing Forex and Stock strategies were not modified.
- No historical data was downloaded.
- No automatic trading process was started.
- `src/forex/` does not exist and was not created.
- `src/stocks/` was not modified.
- `quantconnect/` was proposed only and was not populated with strategies.

QC0 stops here. Strategy development was not started.
