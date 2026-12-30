# PHASE 33 — Alpaca IEX Live Data Activation & Validation

Run window: 2026-12-21 15:40 UTC.  
Scope: enable and validate real Alpaca IEX market data for the existing Trader-Scanner, read-only.  
No stock order was submitted. Forex strategies, OANDA configuration, risk limits, execution, and the emergency halt were not changed. No paid subscription was purchased. No SIP upgrade was made. No API credentials were written to the repository, report, or logs. `.env` was not modified.

## Verdict

**LIVE_SCANNING_NOT_OPERATIONAL / CREDENTIALS_MISSING / IEX_FETCH_NOT_RUN**

Local Alpaca credentials and the market-data enable flag are unset. The provider stayed disabled. No authenticated IEX request was made. The dashboard reports `stock_data_disabled` and `DATA_UNAVAILABLE`. No fixture price was shown as live market data.

| Checkpoint | Result |
| --- | --- |
| Credentials configured | No |
| Enable flag exactly `true` | No |
| IEX access test | Not run |
| Real symbols fetched | None |
| Live scanning operational | No |

## 1. Credential configuration status

Secret values were not printed, logged, or copied.

This project reads:

- `ALPACA_API_KEY_ID`
- `ALPACA_API_SECRET_KEY`
- `ALPACA_MARKET_DATA_ENABLED`

The names `ALPACA_API_KEY` and `ALPACA_API_SECRET` are not read by the current configuration reader.

| Variable | `.env` | Process | Windows User | Windows Machine |
| --- | --- | --- | --- | --- |
| `ALPACA_API_KEY` | unset | unset | unset | unset |
| `ALPACA_API_SECRET` | unset | unset | unset | unset |
| `ALPACA_API_KEY_ID` | unset | unset | unset | unset |
| `ALPACA_API_SECRET_KEY` | unset | unset | unset | unset |
| `ALPACA_MARKET_DATA_ENABLED` | unset | unset | unset | unset |

`.env` exists and remains gitignored. It contains no Alpaca keys. No placeholder or fake credentials were written.

Live data is enabled only when both project credentials exist and `ALPACA_MARKET_DATA_ENABLED` is exactly `true`. That condition is not met.

### Local Windows configuration instructions

Do this on the machine only. Do not paste keys into Cursor chat, ChatGPT, source files, or this report.

1. Open the local gitignored file `E:\Tradexa-main\.env` in a local editor.
2. Add the paper-account market-data values using the project names:

```
ALPACA_DATA_BASE_URL=https://data.alpaca.markets
ALPACA_DATA_FEED=iex
ALPACA_API_KEY_ID=your_local_key_id
ALPACA_API_SECRET_KEY=your_local_secret_key
ALPACA_MARKET_DATA_ENABLED=true
```

3. Save the file. Confirm `.env` is still ignored by Git.
4. Restart the dashboard so it reloads `.env`.
5. Do not set `ALPACA_DATA_FEED=sip`. Do not enable Algo Trader Plus.

Until those local values exist, the provider remains disabled.

## 2. IEX access test result

Not run.

Valid local credentials were not available, so no authenticated Alpaca request was made. The existing adapter was not used for a live fetch. Fixture data was not substituted.

## 3. HTTP status and sanitized errors

No live HTTP request was made, so there is no live HTTP status.

Local sanitized gate result:

| Check | Result |
| --- | --- |
| Configuration reason | `stock_data_disabled` |
| Live data enabled | false |
| Scan status | `DATA_UNAVAILABLE` |
| Provider issue | `provider_unavailable` |

## 4. Symbols successfully fetched

None.

The starter universe remains 20 names. No live symbol was fetched.

## 5. Actual data-feed confirmation

Live IEX feed availability was not confirmed on this account.

The selected integration remains Alpaca IEX. The dashboard shows Provider Alpaca and Feed `iex (inactive)` because live data is disabled. That label is the intended feed, not a confirmed live response.

## 6. Scanner results from real data

Not available.

The 2–3 symbol live test and the 20-stock live scan were not run. Detection thresholds were not changed. No setup was fabricated.

Current scan status: `DATA_UNAVAILABLE`.  
This is not `NO_SETUP_FOUND`.

## 7. Dashboard status

Live dashboard after restart:

- Provider: Alpaca
- Feed: iex (inactive)
- Live data: disabled
- Reason: `stock_data_disabled`
- Last successful refresh: none
- Latest completed candle: none
- Symbols fetched: 0
- Symbols scanned: 0
- Valid setups: 0
- Scan status: `DATA_UNAVAILABLE`
- Results: none
- Orders false, execution false, live false

The page states that no live price is shown. Fixture data was not labeled as live market data.

`GET /api/trader-scanner` remains read-only. POST returns 405. OANDA readiness and Stocks status remained available.

## 8. Tests and TypeScript results

```
npx vitest run tests/trader-scanner.test.ts tests/trader-scanner-provider.test.ts tests/trader-scanner-iex-activation.test.ts tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts tests/stock-dashboard-telegram.test.ts tests/oanda-practice-readiness-dashboard.test.ts
```

Result: 7 files, 53 tests, passed.

`tests/trader-scanner-iex-activation.test.ts`: 8 tests, passed.

| Case | Result |
| --- | --- |
| Missing credentials | `missing_credentials`, live data disabled |
| Disabled enable flag | `stock_data_disabled` even when keys are present |
| Valid credentials | Alpaca IEX selected only when flag is exactly `true` |
| Authentication failure | HTTP 401 mapped to `auth_rejected`; no fixture fallback |
| IEX feed access failure | HTTP 403 mapped to `auth_or_subscription_rejected` |
| Successful response normalization | timestamps and completed daily bars preserved |
| Multi-symbol scanning | AAPL, JPM, TSLA fetched and scanned; `NO_SETUP_FOUND` on flat bars |
| Incomplete daily candle | current-session bar dropped |
| Stale data | rejected |
| Provider failure | `provider_error`; empty results; no fake fallback |

```
npx tsc --noEmit
```

Exit code 0.

## 9. Remaining blockers

1. `ALPACA_API_KEY_ID` is unset.
2. `ALPACA_API_SECRET_KEY` is unset.
3. `ALPACA_MARKET_DATA_ENABLED` is unset, so the enable flag is not exactly `true`.
4. No authenticated IEX request was made.
5. Account-level IEX access is unverified.
6. Live scanner validation on real data was not run.

## 10. Whether live scanning is operational

No.

Live scanning stays disabled until local credentials exist and the enable flag is exactly `true`. After that, a later validation run can perform the minimal IEX fetch.

Phase 33 stops here. Phase 34 was not started.
