# QC1 — Tradexa Legacy Provider and Configuration Integrity Audit

Date: 2026-12-19
Repository: `E:\Tradexa-main`
Branch: `main`
Mode: read-only. No source, strategy, risk, database, environment, provider, or execution setting was changed. No broker was connected. No order was placed. No market data was downloaded. LEAN and Docker were not installed. QC1 integration was not implemented.

This audit waited for human review before any corrective change.

## 1. Executive summary

The existing Forex and Stock systems remain separated. JForex is still the active Forex collection provider. Dukascopy native CSV remains the historical analysis dataset. OANDA Practice remains a separate read-only ledger path. Stock data and paper-broker code stay under `src/stocks/` and `data/tradexa-stocks.db`.

`activeProvider` remains `jforex` and cutover remains `not_approved` because those values are hardcoded in the OANDA modules. `resolveCollectionProvider()` reports a requested provider and never applies an OANDA cutover. Credential presence does not change the active provider.

Candle stores are path-separated. The inspected DEMO, OANDA, native Dukascopy, and JForex live snapshot files do not share a ledger. Duplicate open times were not found in the inspected JSONL stores. Execution flags remain closed. Emergency halt is `fail_closed`. Demo broker-order rows are 0.

QC0 critical-file hashes still match. The working tree is dirty from earlier phases; QC1 did not add to that dirt except for this report.

The full test suite finished with 1,094 passed and 2 timed out. The DEMO signal-panel timeout passed on an isolated re-run. The stock Time Machine fixture replay timed out again at its 20-second limit.

**Verdict: PASS WITH WARNINGS**

Provider selection, ledger isolation, Forex/Stock separation, and execution gates held. Warnings remain for the Time Machine timeout, stale DEMO candles, unused live-quote adapter, latent OANDA `signalAuthorized` seam, incomplete stock database-path guard, and the pre-existing dirty tree.

## 2. Provider status and runtime flow

There is no `src/forex/` directory. Forex code lives in `src/backtest/`, `src/market/`, `src/risk/`, `src/jforex/`, `src/oanda/`, `src/web/`, and `src/commands/`.

### Provider roles

| Provider | Role | Status |
| --- | --- | --- |
| JForex DEMO | Active Forex collection and DEMO callback candles | Active |
| Dukascopy native CSV | Historical EURUSD analysis for Telegram and dashboard `/api/candles` and `/api/analysis` | Active historical, not a live collector |
| Dukascopy downloader / JForex adapter Java services | Acquisition and DEMO protocol | Present; collector lock absent during this audit |
| OANDA Practice | Separate bid-candle ledgers and read-only signal/readiness reports | Partially integrated; not the active collector |
| Biquote live quote | Optional dashboard bid/ask | Unused; `LIVE_QUOTE_PROVIDER` unset |
| Alpaca IEX | Stock market data | Separate stock module; credentials unset |
| Alpaca Paper | Stock paper broker GET-only | Separate stock module; order submission disabled |

### Runtime selection

`src/oanda/marketData.ts` is the collection-provider decision point:

1. `MARKET_DATA_PROVIDER` may be `jforex`, `oanda`, or unset.
2. `resolveCollectionProvider()` always returns `activeProvider: "jforex"` and `cutover: "not_approved"`.
3. A request for `oanda` is reported as `oanda_cutover_not_approved` and is not applied.
4. `readOandaConfig()` requires `OANDA_ENVIRONMENT=practice` and `OANDA_MARKET_DATA_ENABLED=true` plus credentials. Live and fxTrade hosts are rejected.
5. `oandaEndpointAllowed()` permits only `GET` practice EUR_USD candle paths.

`.env.example` states that the active collector stays on JForex until a separate cutover is approved. `MARKET_DATA_PROVIDER` is read by code and is not listed in `.env.example`.

Dashboard `/api/candles` and `/api/analysis` read Dukascopy native CSV through `eurusdDatasetRoot()`. `/api/demo-signal` reads the JForex DEMO store. `/api/oanda-signal` and `/api/oanda-readiness` read the OANDA EURUSD ledger. Those routes do not switch the active collector.

Telegram `src/bot.ts` starts the chat bot and chat store. It does not start JForex collection, OANDA collection, or stock collection.

### Why `activeProvider` is `jforex` and cutover is `not_approved`

Those strings are compile-time constants on the OANDA closed-flag objects and on `CollectionProviderDecision`. Tests assert that `MARKET_DATA_PROVIDER=oanda` still leaves `activeProvider` as `jforex`. No approved cutover record exists in this audit. OANDA Practice credentials can be present without making OANDA the collector.

### Environment names and precedence

Observed names, values not printed:

| Name | Where observed | QC1 classification |
| --- | --- | --- |
| `MARKET_DATA_PROVIDER` | Code only | Unset in process, user, and machine env |
| `OANDA_ENVIRONMENT` | User env | `practice` |
| `OANDA_API_TOKEN` / `OANDA_ACCOUNT_ID` | User env | Set; values not recorded |
| `OANDA_MARKET_DATA_ENABLED` | Code / `.env.example` | Unset, so `readOandaConfig()` returns `oanda_disabled` |
| `JFOREX_DEMO_USERNAME` / `JFOREX_DEMO_PASSWORD` | User env | Set; values not recorded |
| `TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED` | User env | `true` |
| `TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED` | User env | `true` |
| `LIVE_QUOTE_PROVIDER` | Code / `.env.example` | Unset |
| `NATIVE_DATASET_ROOT` | Code | Unset; default native root used |
| `ALPACA_*` / `ALPACA_MARKET_DATA_ENABLED` | `.env.example` | Unset |
| `STOCK_LIVE_TRADING` / `ALPACA_LIVE_TRADING` | Stock config | Unset |

The repository `.env` file contains bot, AI, Tailscale, and dashboard keys only. It does not contain OANDA, JForex, or Alpaca keys. Dashboard and bot startup load `.env` through dotenv. OANDA and JForex readers use `process.env`, so user-level variables remain visible to a process that inherits them.

No conflicting active-provider switch was found. The duplication is intentional layering: JForex collection, Dukascopy history, and OANDA Practice reads coexist, and only JForex is active for collection.

## 3. Data integrity findings

QC1 did not download or collect candles. Ledger inspection recorded counts, labels, and timestamps only. Prices were not printed.

### Ingestion paths

1. **JForex DEMO callbacks**  
   Adapter → `src/jforex/demoClient.ts` → `appendDemoCandle()` → `output/demo-signal-candles/eurusd-bid.jsonl`.  
   Last-accepted opens are journaled separately. `data/jforex-live/eurusd-closed-bars.json` is a closed-bar snapshot, not the DEMO strategy store.

2. **Dukascopy native history**  
   `services/dukascopy-downloader/output/EURUSD_native_timeframes_3y/{M5,M15,M30,H1,H4,D1}/*.csv`.  
   Read by `src/market/nativeCandles.ts`. Dashboard labels this source as native bid CSV, not a live feed, and not the DEMO strategy series.

3. **OANDA Practice REST**  
   Practice GET candles → `parseOandaCandle()` → `output/oanda-practice-candles/`.  
   EURUSD uses combined `eurusd-bid.jsonl`. GBPUSD, USDJPY, AUDUSD, USDCHF, and USDCAD use split H1/H4 files.  
   `fetchPracticeCandles()` returns `ledgerWritePermitted: false`. Writes happen only through the ledger append helpers.

### Cross-write protection

- `demoStorePathAllowed()` rejects historical-production, historical-segments, M1, Dukascopy downloader output, and `/oanda-practice-candles/`.
- `oandaLedgerPathAllowed()` rejects DEMO signal, DEMO collection, historical-production, historical-segments, M1, and Dukascopy downloader output.
- Split OANDA ledgers reject the protected EURUSD combined filename.
- Tests cover `protected_path_rejected` for OANDA writes into a JForex path and DEMO writes into blocked paths.

Multiple providers cannot write the same default ledger through the production path helpers. Both EURUSD files are named `eurusd-bid.jsonl`, but they live in different directories and carry different record schemas.

### Duplicate detection, timestamps, completeness, source identification

**DEMO store**

- 135 records, 0 invalid lines, 0 duplicate timeframe/open keys.
- Environment `DEMO`, instrument `EURUSD`, periods `H1` and `H4`.
- Origins `on_bar` and `bar_feed`.
- First open `2026-11-30T12:00:00.000Z`, last open `2026-12-05T06:00:00.000Z`.
- Duplicate same-price same-origin bars are accepted as duplicates. Conflicting duplicates are rejected.
- Incomplete or invalid OHLC is rejected by `candleValueIssue`.
- Two rejection-journal lines exist.

**OANDA stores**

- All inspected files parsed. Provider `oanda`, environment `practice`, source `oanda_rest_candle`.
- EURUSD combined ledger: 1,031 records, H1 and H4, first open `2026-08-26T20:00:00.000Z`, last open `2026-12-18T13:00:00.000Z`, 0 duplicate timeframe/open keys.
- Other pairs: about 500 H1 and 516 H4 records each, 0 duplicate keys.
- `parseOandaCandle()` requires `complete: true`, bid OHLC, aligned timestamps, and a closed bar.
- Identical duplicates are ignored. Conflicting duplicates are rejected.
- Source is stored on every OANDA record.

**Dukascopy native**

- Default root present.
- M5, M15, M30, H1, H4, and D1 each have 1,097 CSV files.
- Native reader requires the CSV header `time_utc,open,high,low,close,volume` and reads completed files only.

**JForex live snapshot**

- `data/jforex-live/eurusd-closed-bars.json` reports provenance `DUKASCOPY_LIVE`, `h1Status` `valid`, `h4Status` `valid`, 420 H1 bars, 303 H4 bars.
- `validateLiveClosedBars()` rejects caller-supplied `DUKASCOPY_LIVE`. That snapshot is not accepted as minted live provenance by the closed-bar validator.

### Separate storage confirmation

| Store | Path | Writer |
| --- | --- | --- |
| DEMO strategy candles | `output/demo-signal-candles/eurusd-bid.jsonl` | JForex DEMO append |
| OANDA Practice candles | `output/oanda-practice-candles/` | OANDA ledger append |
| Native historical CSV | `services/dukascopy-downloader/output/EURUSD_native_timeframes_3y` | Dukascopy downloader, not this audit |
| Live closed-bar snapshot | `data/jforex-live/eurusd-closed-bars.json` | Existing snapshot file |
| Chat / decisions | `data/tradexa.db` | Chat store |
| DEMO execution audit | `data/tradexa-demo.db` | DEMO execution store |
| Stocks | `data/tradexa-stocks.db` | Stock store |

DEMO candles are stale relative to `2026-12-19T06:44:41.277Z`. The last DEMO open is `2026-12-05T06:00:00.000Z`. Collector lock was absent. Scheduled task `TradexaDemoCollectorSupervisor` was `Ready`. QC1 did not start or stop it.

## 4. Forex and Stock isolation findings

Stock modules under `src/stocks/` contain no `jforex`, `oanda`, `dukascopy`, or `EURUSD` references. They do not import Forex risk limits.

Shared process surfaces:

- Dashboard `src/web/api.ts` dispatches `/api/stocks*` to `handleStockDashboardRoute()`.
- Telegram `src/commands/register.ts` registers stock monitoring commands from `src/commands/stocks.ts`.
- Those shared files are routing only. Stock routes are GET-only and accept `TSLA` only.

Databases:

- Forex chat: `data/tradexa.db` with `messages`, `decisions`, `daily_loss_*`, `usage`.
- Forex DEMO execution: `data/tradexa-demo.db` with DEMO audit, authorization, and order tables.
- Stocks: `data/tradexa-stocks.db` with `stock_*` tables only. Instrument `TSLA`. `stock_market_candles` count is 0.

Risk:

- Forex defaults remain `maxRiskPercent` 2, `maxLots` 2, `maxDailyLoss` 100.
- Stock risk config is a separate required-key set and does not read Forex balances.

Provider-migration code in `src/oanda/` does not import `src/stocks/`. Stock Alpaca config rejects live trading hosts and non-IEX feed settings. No stock path writes Forex ledgers.

Isolation gap: `assertStockDatabasePath()` rejects `tradexa.db` and does not reject `tradexa-demo.db`. The default stock path is `data/tradexa-stocks.db`, and the inspected stock database contains only stock tables. The gap is a guard weakness, not an observed mix.

## 5. Execution safety verification

| Gate | Observed value | Evidence |
| --- | --- | --- |
| `ordersEnabled` | `false` | OANDA closed flags, dashboard, supervisor lock records |
| `orderAuthorized` | `false` | OANDA, dashboard, stock submit/risk |
| `executionAvailable` | `false` | OANDA, dashboard, stock dashboard |
| `liveTradingEnabled` / `liveTrading` | `false` | Dashboard uses `liveTradingEnabled`; OANDA reports use `liveTrading` |
| `manualDemoExecutionEnabled` | `false` | Dashboard flags |
| `signalEligible` | `false` | OANDA signal report and production readiness report |
| `signalAuthorized` | `false` | OANDA closed flags |
| `PRACTICE_ORDER_NETWORK_ENABLED` | `false` | `src/oanda/practiceExecution.ts` |
| OANDA Practice submission | Disabled | `submitPracticeOrder()` returns `EXECUTION_DISABLED` and `transportCalls: 0` |
| Alpaca Paper submission | Disabled | `STOCK_PAPER_ORDER_SUBMISSION_ENABLED = false`; `submitPaperOrder()` returns `SUBMISSION_DISABLED`, `networkCalled: false` |
| `STOCK_BROKER_EXECUTION_ENABLED` | `false` | `src/stocks/broker/alpaca/types.ts` |
| JForex adapter submit | Not implemented | `FUTURE_JFOREX_EXECUTION.submitImplemented = false`; `demoClient` rejects execution ops with `execution_not_available` |
| Dashboard order POST | 403 | `/api/order`, `/api/demo/submit`, `/api/submit` |
| Emergency halt | `fail_closed` | Latest `demo_audit_events` halt detail |
| Manual approval | Required and unused for live submit | OANDA authorization remains closed; stock human approval cannot submit while flags are false |
| Demo broker orders | 0 rows | `tradexa-demo.db` |

Alpaca paper transport allowlists GET paths only. `POST /v2/orders` is not allowlisted.

`evaluateOandaReadiness(..., signalAuthorized = true)` can return `signalEligible: true` in a unit test. Production dashboard readiness uses `readOandaSignalReport()` and `buildPracticeReadinessReport()`, which keep `signalEligible: false`. No production caller of `evaluateOandaReadiness()` was found. The seam is unused and should stay unused.

QC1 did not change any execution setting.

## 6. Git and hash comparison

`git status` shows a large dirty tree that predates QC1: modified JForex, dashboard, Dukascopy, and risk files, plus untracked `src/oanda/`, `src/stocks/`, tests, and phase reports. QC1 did not reset, revert, stash, or overwrite those changes.

QC0 critical-file SHA-256 comparison:

| File | QC0 hash | QC1 hash | Match |
| --- | --- | --- | --- |
| `src/backtest/strategies.ts` | `54E224089E00A60E93D0FF0BFA1ED13C78AF023BE063DBF55051761D40F17123` | same | yes |
| `src/risk/limits.ts` | `BC044D4454BAC3C7BAA7F1F2657B3BA747B2B3E976FB299F1CB462EB9EEE9A62` | same | yes |
| `src/oanda/practiceOrder.ts` | `6AFA4CBE3D608286B3F63F8031800A43B75D6F7516B2AF019434EED6EEA57062` | same | yes |
| `src/oanda/practiceExecution.ts` | `665D64E5AB481F8939F5C0DF4CCC7C26D7B21AA88EF157A7F9FFB54A52509F67` | same | yes |
| `src/stocks/scanner/types.ts` | `834B3A205ED3771E198F5B4B4A7EF76ABBBFDDE1B19004DACD2C32F74EDA5125` | same | yes |
| `src/stocks/scanner/scan.ts` | `8C9C623A85F43D797DA361F89F849B93DE35A207862D421C11A947F8B5A56F15` | same | yes |
| `src/stocks/risk/manager.ts` | `D003C06A9EA3549D3C7C6E22314360BF9435A35EC96D7D4F3AC54F0823AEE06F` | same | yes |
| `src/stocks/broker/alpaca/types.ts` | `2AC0ADB241D86303A75C19E204F602A2093A7E704AF0D7A7DCAB1297D4D118F1` | same | yes |
| `src/stocks/broker/alpaca/submit.ts` | `E11F6160D8CD49B62C7A086F47E49156F775A53AA26DF539199A1DAFDC7B7D64` | same | yes |
| `src/web/api.ts` | `F73C99E2A549A813C135DD7903E5D2B74D6FFD48201C53B9FE6CE50B14A9FFD2` | same | yes |
| `src/web/server.ts` | `AC73504850EE4C59ED786C70603673FE4D5344897482A1D02E915490FF964F3B` | same | yes |
| `src/commands/register.ts` | `3C5179AD5B759BF2B003858373C355B35C9220E339B2AEBB5E309A0D9B3A5F40` | same | yes |
| `src/stocks/storage/store.ts` | `8347EB911F53B9466D3DB9F2A1FDC0342D4D41A0C62BB15C8B49D5052FA2376D` | same | yes |

Additional QC1 hashes, recorded for later comparison:

| File | SHA-256 |
| --- | --- |
| `src/backtest/types.ts` | `10A75173D2BC395545FDDA9E3C92431697A659D9E1CF0C8B9738F107FA953441` |
| `src/oanda/marketData.ts` | `2D776DC17A3449F0130197F206B0FFC4FC870095FE471A05E9C443885AFDCBE2` |
| `src/oanda/ledger.ts` | `80783B0008AF034642044546A3C063EC1473C3169104570504E5630AB5720F86` |
| `src/jforex/demoCandleStore.ts` | `6FAEE8A82AC75C0363C963866F3FC182222BA039D7CC3C3E3FA9E951351361C7` |
| `src/jforex/demoProtocol.ts` | `A213BD7973892DAB6E65857A32BB65C6068F323805BD02ABDCA79AAB5EBD6542` |
| `src/market/nativeCandles.ts` | `EC96CBADF7C9B1B352A2E7CD5D20DCD91851F9B0F678C153850D60209E445CD2` |
| `src/stocks/config/alpaca.ts` | `1D0576F33B6643DF50106DC06D295A4253C2253877133F29A79122B8A6C6F82C` |

### Tests

`npm test` (`vitest run --passWithNoTests`):

- Full suite: 133 files, 1,096 tests, 1,094 passed, 2 failed, duration 57.50s.
- Failure 1: `tests/jforex-demo-signal-panel.test.ts` “shows a sell candidate only from the existing evaluator” timed out at 5,000 ms. Isolated re-run of that file passed, 10/10.
- Failure 2: `tests/stock-timemachine.test.ts` “replays all five setup types from fixtures” timed out at 20,000 ms. Isolated re-runs also timed out at about 23.1 seconds.

No source file was edited to make tests pass.

## 7. Confirmed issues, risks, and unknowns

### Confirmed issues

1. Stock Time Machine fixture replay currently exceeds its 20-second test timeout on this machine.
2. DEMO strategy candles stop at `2026-12-05T06:00:00.000Z`. The collector was not running during QC1.
3. The working tree is dirty and includes untracked OANDA and Stock trees. That is pre-existing, not a QC1 edit.

### Risks

1. `evaluateOandaReadiness()` can mark `signalEligible: true` if a future caller passes `signalAuthorized: true`.
2. `assertStockDatabasePath()` does not reject `tradexa-demo.db`.
3. OANDA and JForex credentials exist in the user environment. `OANDA_MARKET_DATA_ENABLED` is unset, so OANDA config currently fails closed. Enabling that flag later would allow Practice reads without changing `activeProvider`.
4. Shared dashboard and Telegram processes host Forex and Stock routes. Isolation depends on path dispatch, not separate processes.
5. `output/` candle ledgers are not fully covered by the current `.gitignore` allowlist of output exceptions. Accidental commits of ledgers are a repository risk.
6. A later QuantConnect path that reused OANDA or Alpaca credentials inside LEAN could bypass Tradexa's closed execution flags. QC0 already forbade that.

### Unknowns

1. Whether the Time Machine timeout is machine load or a replay-cost regression. Isolated runs still exceeded 20 seconds.
2. Whether `TradexaDemoCollectorSupervisor` is intended to be idle. QC1 observed `Ready` and did not inspect task history beyond that state.
3. Native CSV internal gap quality was not re-audited bar by bar. File counts and root presence were recorded.
4. `.env` was not used as the OANDA/JForex secret store. Process inheritance of user variables was observed; a future service account might not inherit those variables.

## 8. Recommended minimal corrective actions

These are recommendations only. QC1 made none of them.

1. After human review, re-time the stock Time Machine fixture replay and either restore it under 20 seconds or raise that one test timeout with evidence.
2. Keep `activeProvider` hardcoded to `jforex` until a separately approved cutover exists.
3. Leave `OANDA_MARKET_DATA_ENABLED` unset unless a later read-only collection phase is explicitly authorized.
4. Document `MARKET_DATA_PROVIDER` in `.env.example` as ignored for cutover.
5. Extend `assertStockDatabasePath()` to reject `tradexa-demo.db` as well as `tradexa.db`.
6. Do not call `evaluateOandaReadiness()` with `signalAuthorized: true` from production code.
7. Keep QuantConnect research in a new `quantconnect/` directory and ingest JSON read-only, without editing Forex or Stock strategies.
8. Do not give OANDA, JForex, or Alpaca credentials to LEAN.

## 9. QuantConnect compatibility

`quantconnect/` is absent. `src/forex/` is absent. A new top-level `quantconnect/` directory can sit beside `src/` without moving JForex, Dukascopy, OANDA, or Stock modules.

Read-only JSON ingestion can be added later as a new reader with schema validation. It does not require changes to:

- `src/backtest/strategies.ts`
- `src/stocks/scanner/scan.ts`
- Forex or Stock risk limits
- OANDA or Alpaca execution flags

The ingestion reader must treat every imported signal as unauthorized. It must not write Forex or Stock candle ledgers, and it must not call broker adapters.

## 10. Final verdict

**PASS WITH WARNINGS**

The legacy JForex, Dukascopy, and OANDA layout is coherent: JForex remains the active collector, Dukascopy remains historical analysis, OANDA remains a separate Practice ledger, and Stock remains isolated. Execution remains disabled. QC0 hashes match.

Warnings that should be reviewed before QC integration: the stock Time Machine timeout, stale DEMO candles, the unused OANDA signal-authorization seam, the incomplete stock database-path guard, and the dirty working tree.

QC1 stops here. No corrective change was made.
