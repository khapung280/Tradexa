# QC2 — QuantConnect Research Foundation

Date: 2026-12-19
Repository: `E:\Tradexa-main`

QC2 created an isolated QuantConnect research foundation. It did not implement strategies, install LEAN, download data, connect a broker, or start an execution pipeline.

Reports read first:

- `QUANTCONNECT_QC0_ARCHITECTURE_REPORT.md`
- `QC1_LEGACY_PROVIDER_INTEGRITY_REPORT.md`
- `QC1_1_TARGETED_HARDENING_REPORT.md`

## 1. Created directory structure

```
quantconnect/
  README.md
  tsconfig.json
  forex/README.md
  stocks/README.md
  shared/README.md
  contracts/SPEC.md
  contracts/tradexa.qc.signal.v1.schema.json
  contracts/fixtures/
  validation/README.md
  validation/validateSignal.ts
  models/README.md
  exports/README.md
  tests/README.md
  tests/signal-contract.test.ts
  tests/isolation.test.ts
```

All QuantConnect files are inside `quantconnect/`. No `src/` module was edited. No Node.js ingestion reader was added to the existing application.

## 2. Signal contract specification

Contract version: `tradexa.qc.signal.v1`

Required fields:

- `contract_version`
- `symbol`
- `asset_class`
- `timeframe`
- `signal`
- `model_id`
- `model_version`
- `signal_timestamp`
- `data_timestamp`
- `data_source`
- `validation_status`
- `evidence`
- `execution_authorized`

Allowed signals: `BUY`, `SELL`, `WAIT`.

`execution_authorized` must be the boolean `false`. The string `"false"` is rejected.

Asset class and timeframe:

- `forex`: `M1`, `M5`, `M15`, `M30`, `H1`, `H4`, `D1`
- `us_equity`: `1m`, `5m`, `1d`

Confidence is omitted unless `confidence_calibrated` is `true` and `confidence` is a finite number from 0 to 1. Valid fixtures do not invent uncalibrated scores.

The full field rules are in `quantconnect/contracts/SPEC.md`. The JSON Schema is `quantconnect/contracts/tradexa.qc.signal.v1.schema.json`.

Valid fixtures:

- `valid-forex-buy.json`
- `valid-forex-sell.json`
- `valid-stock-wait.json`
- `valid-forex-wait-calibrated-confidence.json`

Invalid fixtures:

- `invalid-execution-authorized-true.json`
- `invalid-execution-authorized-string.json`
- `invalid-signal-hold.json`
- `invalid-stock-forex-timeframe.json`
- `invalid-missing-model-version.json`
- `invalid-contract-version.json`
- `invalid-timestamp.json`
- `invalid-missing-data-source.json`
- `invalid-uncalibrated-confidence.json`

## 3. Validation tests and results

`validateQcSignal()` checks required fields, allowed signals, asset-class/timeframe/symbol consistency, UTC timestamps, model version, data source, contract version, evidence, calibrated confidence, and `execution_authorized: false`. Invalid input is rejected and not repaired.

Focused command:

```
npx vitest run quantconnect/tests/signal-contract.test.ts quantconnect/tests/isolation.test.ts
```

Result: 2 files, 7 tests, all passed.

The fixture test accepted every `valid-*.json` file and rejected every `invalid-*.json` file. Additional cases rejected `execution_authorized: true`, a missing flag, and the string `"false"`.

Typecheck:

```
npx tsc -p quantconnect/tsconfig.json --pretty false
npx tsc --noEmit --pretty false
```

Both passed. The root `tsconfig.json` still includes only `src/**/*.ts`. QuantConnect uses its own `quantconnect/tsconfig.json`.

## 4. Isolation verification

- `src/` contains no `quantconnect`, `validateQcSignal`, or `tradexa.qc.signal` references.
- `quantconnect/` TypeScript files do not import `src/`, OANDA, JForex, or Stock modules.
- Isolation test `quantconnect/tests/isolation.test.ts` passed.
- Existing Forex strategies, Stock setups, provider selection, databases, candle ledgers, risk managers, and execution flags were not modified.

Critical-file hashes remain:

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
| `src/stocks/storage/store.ts` | `B48D85E960CDDDE417FE6A076032FBA940C530B22C9E3B418396069FC189E9B2` |
| `src/oanda/eligibility.ts` | `9250513DDDC7B7E64AB82349CDA75B888DF12ED78521C058F9FFEA80E4968E41` |
| `src/oanda/marketData.ts` | `2D776DC17A3449F0130197F206B0FFC4FC870095FE471A05E9C443885AFDCBE2` |

`src/stocks/storage/store.ts` and `src/oanda/eligibility.ts` hashes match the QC1.1 post-hardening values, not the older QC0 values.

## 5. Existing project files changed

None. QC2 added `quantconnect/` and this report only.

Unrelated dirty working-tree files were left as they were.

## 6. Remaining dependencies and blockers

LEAN is not installed or runnable as a Tradexa research engine in this phase.

Before actual backtesting, a later phase would still need:

- A decision on LEAN CLI versus a source build
- Paid QuantConnect organization membership if the official CLI path is used
- A running Docker engine for local CLI research and backtests
- Licensed local historical data; cloud access is not a local dataset
- No broker credentials copied into `quantconnect/`

QC2 did not install Docker, LEAN CLI, or Python packages. QC2 did not download historical data.

Known DEMO signal-panel timeout:

- QC1 and QC1.1 recorded that `tests/jforex-demo-signal-panel.test.ts` “shows a sell candidate only from the existing evaluator” can exceed its 5,000 ms timeout during a full-suite run.
- QC2 did not edit, skip, or weaken that test.
- Isolated re-run during QC2: 10/10 passed.
- Full-suite run during QC2: 135 files, 1,104 tests, all passed, including that DEMO test.
- The known timeout remains an intermittent full-suite risk. This passing run does not close it.

Other remaining warnings from earlier phases: stale DEMO candles, dirty working tree, and the `.gitignore` `data/` rule that currently matches `src/stocks/data/`.

## 7. Execution safety verification

| Gate | QC2 observation |
| --- | --- |
| `activeProvider` | `jforex` |
| `cutover` | `not_approved` |
| `PRACTICE_ORDER_NETWORK_ENABLED` | `false` |
| `STOCK_PAPER_ORDER_SUBMISSION_ENABLED` | `false` |
| `STOCK_BROKER_EXECUTION_ENABLED` | `false` |
| QuantConnect `execution_authorized` | must be `false` |
| Broker connection | none |
| Order submission | none |
| Collector start | none |
| Historical download | none |

Full suite after QC2: 1,104 passed, 0 failed. The known DEMO timeout did not appear in that run and was not hidden.

## 8. Final verdict

**PASS WITH WARNINGS**

The isolated `quantconnect/` foundation, `tradexa.qc.signal.v1` contract, fixtures, and validator are in place. Existing Forex and Stock systems were not modified. Execution remains disabled.

Warnings remain because LEAN is not installed, local research data is not present, paid CLI/data requirements are unresolved, and the known DEMO signal-panel full-suite timeout is still an intermittent risk.

QC2 stops here. Strategy implementation was not started.
