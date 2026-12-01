# DEMO collection runbook — 30 November 2026

Preparation only. Do not start this run while reading this document. The runner opens a Dukascopy DEMO session only when it is launched with `TRADEXA_DEMO_COLLECTION_AUTHORIZED=true`. That flag is not set by the repository.

Planned start: Monday 30 November 2026, 08:00 UTC (13:45 NPT).

Reaching 200 H1 candles and 200 H4 candles does not produce a BUY or SELL. After both series are eligible, the existing strategies still have to agree on a fresh candidate. If they do not, keep observing. Do not change a threshold and do not invent a signal.

One process should not be assumed to stay connected for the whole H4 warm-up. H4 eligibility is on the order of weeks of completed bars. Stop safely, then resume under a new authorization and a new run id. The candle file is what carries the series across restarts.

## Command

From `E:\Tradexa-main`, with the dedicated DEMO variables already in the process environment:

```powershell
$env:TRADEXA_DEMO_COLLECTION_AUTHORIZED = "true"
$env:TRADEXA_DEMO_COLLECTION_RUN_ID = "20261130T0800Z"
npx tsx scripts/demo-collection-20261130.ts
```

The runner is `scripts/demo-collection-20261130.ts`. It calls `runAuthorizedDemoCollection` in `src/jforex/demoCollectionRun.ts`, which starts `createJforexDemoClient`. The client launches `com.tradexa.jforexdemo.DemoAdapterMain`.

Do not put passwords in the command line. The runner does not open `.env` and does not print credential values. If a required name is missing it exits `configuration_not_ready` and lists the missing names.

Leave `TRADEXA_JFOREX_CONNECT_TIMEOUT_MS` unset. The runner deletes it from the adapter environment if it is present, including the old `90000` historical-fetch override. The adapter then uses its default.

## Endpoint and timeouts

DEMO JNLP, from `DemoConfig.DEMO_JNLP`:

`http://platform.dukascopy.com/demo_3/jforex_3.jnlp`

Default connect timeout: 30 seconds (`DemoConfig.DEFAULT_CONNECT_TIMEOUT_MS`). Attempts: 3. Java waits 95 seconds for the start response (3 × 30 seconds + 5 seconds). The Node start wait is 110 seconds (95 + 15). Those figures are the unset-environment defaults in `src/jforex/demoProtocol.ts`. This run does not replace them.

## Before launch

The run id must be new. The directory `output/demo-collection/<run id>/` is refused if it already exists, so this command cannot overwrite `output/phase10-final-observation`, `output/phase10-h1-observation`, or an earlier collection log.

The strategy file is `output/demo-signal-candles/eurusd-bid.jsonl` unless `TRADEXA_DEMO_CANDLE_STORE` names another allowed path. Preflight reads it and does not rewrite it.

- Missing file: the run may create it by appending the first accepted candle.
- Existing valid file: the run appends. It does not truncate.
- Corrupt file, a second account fingerprint, or a protected historical path: the process exits 2 and does not start the adapter.

Required identity flags, already used by the read-only client:

- `TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED=true`
- `TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED=true`
- `JFOREX_DEMO_USERNAME`
- `JFOREX_DEMO_PASSWORD`

Emergency halt stays `fail_closed`. This command does not enable `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, or `liveTradingEnabled`.

## What confirms the session

Progress lines are appended to `output/demo-collection/<run id>/progress.jsonl`. The account fingerprint is masked. The password is not written.

1. Identity. The first account snapshot must be account type `DEMO`, not global, with a 64-character fingerprint. Anything else exits `identity_rejected`. A fingerprint that differs from the one already in the store exits `account_fingerprint_mismatch`. The two are not merged.
2. H1 callbacks. `h1Callbacks` and `h1Accepted` increase when `IStrategy.onBar` delivers a completed EURUSD BID hour. The stored origin is `on_bar`. An H1 bar from the H4 feed is rejected and does not take the candle's slot.
3. H4 callbacks. `h4Callbacks` and `h4Accepted` increase when `IBarFeedListener` delivers a completed EURUSD `FOUR_HOURS` BID bar. The stored origin is `bar_feed`. An H4 bar from `onBar` is rejected as `h4_on_bar_not_strategy_origin` and does not block the feed.
4. Persistence. The JSONL file gains one line per accepted candle. A second delivery of the same open is not a second line.
5. Counts. Either read the progress fields or, without connecting, run:

```powershell
npx tsx scripts/demo-collection-20261130.ts --status
```

`--status` only reads the store and prints the same panel the dashboard uses. It does not start Java.

6. Continuity. A weekend close stays in the same epoch. An unexpected hole starts a new epoch, keeps the old rows, and the runner exits `h1_continuity_failure` or `h4_continuity_failure` (code 3). Do not delete the file and do not fill the hole with `IHistory` or `history_backfill`. `history_backfill` is quarantined and is not used to repair this series.

## Stop

Ctrl+C or SIGTERM. The runner calls the client's read-only `stop` and writes `exit.json` in that run directory. The candle file is left in place.

If the adapter drops, progress ends with `session_not_connected`. The same stop path runs. Do not reuse the run directory.

## Resume

Use a new run id and the same store path. Example, only under a separate authorization:

```powershell
$env:TRADEXA_DEMO_COLLECTION_AUTHORIZED = "true"
$env:TRADEXA_DEMO_COLLECTION_RUN_ID = "20261130T0800Z-resume-2"
npx tsx scripts/demo-collection-20261130.ts
```

On start, the client reads the store and restores the latest contiguous epoch for the same fingerprint. Rows from another fingerprint are not copied in. A gap epoch is not stitched back to the old one. Warm-up eligibility is 200 accepted H1 candles and 200 accepted H4 candles in the current epochs, not 200 rows scattered across a hole.

The dashboard does not start this runner. `npm run dashboard` and the DEMO signal page read the store. The Market page remains historical CSV and is labeled that way.
