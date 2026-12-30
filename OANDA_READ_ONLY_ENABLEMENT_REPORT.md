# OANDA Practice read-only market-data enablement

Enablement time: 2026-12-19 07:38 UTC (Saturday).  
Scope: enable OANDA Practice market-data GET access only.  
This phase did not submit an order, start a collector, append a candle ledger, change the active provider, approve cutover, or clear the emergency halt. Credential values are omitted.

## 1. Exact files changed

No source, test, `.env`, ledger, or database file was modified.

| Item | Change |
| --- | --- |
| Windows User environment | `OANDA_MARKET_DATA_ENABLED` set to `true` |
| Windows Machine environment | unchanged |
| `.env` | unchanged; still contains no `OANDA_*` keys |
| `OANDA_API_TOKEN` / `OANDA_ACCOUNT_ID` | not read into this report, not copied, not modified |
| `src/oanda/*` | unchanged |
| OANDA ledger `output/oanda-practice-candles/eurusd-bid.jsonl` | unchanged; 464809 bytes; last write 2026-12-18 14:05:55 UTC |
| JForex ledger `output/demo-signal-candles/eurusd-bid.jsonl` | unchanged |
| `data/tradexa-demo.db` | unchanged; last write 2026-11-20 12:05:14 UTC |
| This report | created: `OANDA_READ_ONLY_ENABLEMENT_REPORT.md` |

`readOandaConfig()` already required `OANDA_MARKET_DATA_ENABLED=true` together with `OANDA_ENVIRONMENT=practice` and the existing credentials. The code path did not need a source change. The missing piece was the User-environment flag.

A process that was already running before this change still has the old environment until it is restarted. New processes inherit the User value.

## 2. Environment flag configuration status

Observed after the User-environment write:

| Variable | Process | User | Machine | `.env` |
| --- | --- | --- | --- | --- |
| `OANDA_MARKET_DATA_ENABLED` | `true` | `true` | unset | absent |
| `OANDA_ENVIRONMENT` | `practice` | `practice` | unset | absent |
| `OANDA_API_TOKEN` | present | present | unset | absent |
| `OANDA_ACCOUNT_ID` | present | present | unset | absent |
| `MARKET_DATA_PROVIDER` | unset | unset | unset | absent |

`readOandaConfig(process.env)` result: `{ ok: true, environment: "practice", credentials: "present" }`.

The flag is consumed only by `readOandaConfig()`. Successful config allows Practice GET readers for candles, account summary, instrument metadata, pricing, and related read-only transaction lookups. It does not enable order POST, live hosts, provider switching, or cutover.

## 3. Read-only GET validation results

One bounded Practice GET set ran at 2026-12-19 07:38:51 UTC through the official readers. The transport allowlist accepted GET only. Every recorded call used method `GET`. No order path was called. Candle prices were not printed. The candle response was not written to the ledger.

| Request | Result |
| --- | --- |
| `GET /v3/accounts/{id}/summary` | success, 1 attempt |
| `GET /v3/accounts/{id}/instruments?instruments=EUR_USD` | success, 1 attempt |
| `GET /v3/accounts/{id}/pricing?instruments=EUR_USD` | `not_tradeable`, 1 attempt |
| `GET /v3/accounts/{id}/instruments/EUR_USD/candles` H1 2026-12-18 21:00–22:00 UTC | success, 1 completed candle, latest open 2026-12-18 21:00 UTC |

Account summary: currency USD, balance 100000, NAV 100000, unrealized P/L 0, margin used 0, margin available 100000, open EUR/USD trades 0. Account ID is omitted.

Instrument: EUR_USD, display precision 5, pip location -4.

Quote: Saturday remains inside the OANDA weekend close. `parsePracticeEurUsdPrice()` returned `not_tradeable` because `tradeable` was not true. The Practice host was reached. Account and candle GETs succeeded in the same run, so this is a closed-market quote result, not an API, credential, or configuration failure. Bid/ask were not accepted. The 15-second freshness gate was not reached.

Candle GET: `ledgerWritePermitted` remained false. Ledger size and mtime were unchanged after the read. This phase did not collect or append the missing Friday bars.

All successful and rejected read results kept `ordersEnabled`, `orderAuthorized`, `executionAvailable`, `liveTrading`, and `signalEligible` false, `activeProvider` `jforex`, and `cutover` `not_approved`.

## 4. Order execution disabled proof

| Gate | Observation |
| --- | --- |
| `PRACTICE_ORDER_NETWORK_ENABLED` | `false` |
| `submitPracticeOrder()` | `EXECUTION_DISABLED`, reason `execution_disabled`, `transportCalls: 0`, `orderSubmitted: false` |
| `ordersEnabled` | false |
| `orderAuthorized` | false |
| `executionAvailable` | false |
| `liveTrading` / `liveTradingEnabled` | false |
| `signalEligible` | false |

`submitPracticeOrder()` returned without a network transport. The bounded validation transport recorded only the four GET paths listed above.

## 5. Provider and cutover status

`resolveCollectionProvider(process.env)` after enablement:

| Field | Value |
| --- | --- |
| `activeProvider` | `jforex` |
| `requestedProvider` | `unset` |
| `cutover` | `not_approved` |
| `oanda` | `configured_not_active` |
| `reason` | `oanda_configured_not_active` |
| `ordersEnabled` | false |
| `liveTradingEnabled` | false |

OANDA is configured for Practice reads and is not the active collector. Provider switching did not occur. Cutover remains `not_approved`.

## 6. Emergency halt status

`readEmergencyHalt()` on `data/tradexa-demo.db` returned `fail_closed`. The database was opened read-only. Size and mtime were unchanged. The halt was not cleared or modified.

## 7. Test and typecheck results

Focused tests:

```
npx vitest run tests/oanda-market-data.test.ts tests/oanda-practice-read.test.ts tests/oanda-practice-pricing.test.ts tests/oanda-practice-execution.test.ts tests/oanda-forward-collector.test.ts
```

Result: 5 files passed, 42 tests passed.

Typecheck:

```
npx tsc --noEmit
```

Result: exit code 0.

## 8. Remaining blockers

Market-data GET is enabled. Practice readiness for a later signal evaluation or trade is still blocked by:

1. Forex market is closed until Sunday 17:00 America/New_York. The live quote remains `not_tradeable`.
2. The OANDA H1/H4 ledger is still behind the Friday 2026-12-18 close. This phase did not collect or append candles.
3. Latest stored-bar evaluation remains `NO_CONFIRMED_SIGNAL`.
4. `signalEligible` remains false.
5. Emergency halt remains `fail_closed`.
6. Order execution remains disabled.
7. Active provider remains JForex; cutover remains `not_approved`.
8. Already-running processes need a restart before they inherit the new User flag.

## Success condition

OANDA Practice market-data GET is enabled. `readOandaConfig()` succeeds. Account, instrument, and completed-candle GETs succeeded. The closed-market quote returned `not_tradeable`. Order submission, `submitPracticeOrder()`, `PRACTICE_ORDER_NETWORK_ENABLED`, live trading, provider switching, and cutover remain closed.

This phase stops here. Candle collection and trading were not started.
