# PHASE 50 — Alpaca Credential & Market Data Recovery

Run window: 2026-12-23.  
Scope: diagnose the Alpaca IEX authentication failure from Phase 49 and add explicit market-data credential selection.  
No paper or live order was submitted, modified, or cancelled. PaperBroker submission remained disabled. `.env` and credentials were not modified.

## 1. Root cause

Phase 49 found that `ALPACA_API_KEY_ID` / `ALPACA_API_SECRET_KEY` returned HTTP 401 from Alpaca IEX, while the separate paper key pair returned HTTP 200.

This phase re-checked the live credentials without printing secrets:

| Check | Result |
| --- | --- |
| Market-data keys present and well-formed | Yes |
| Paper keys present and well-formed | Yes |
| The two key pairs are distinct | Yes |
| Quotes, surrounding whitespace, or swapped key/secret | No |
| `ALPACA_MARKET_DATA_ENABLED` | `true` |
| Feed | default `iex` |
| IEX GET with market-data keys | HTTP 401, nginx `Authorization Required` |
| IEX GET with swapped market-data key/secret | HTTP 401 |
| IEX GET with no credentials | HTTP 401 |
| Paper account GET with market-data keys | HTTP 401 JSON `unauthorized.` |
| IEX GET with paper keys | HTTP 200 |
| Paper account GET with paper keys | HTTP 200 |

The configured market-data key pair is rejected by both `https://data.alpaca.markets` and `https://paper-api.alpaca.markets`. The failure is invalid or revoked credentials, not a feed, symbol, timeframe, pagination, or parser defect. The IEX host itself is reachable. The current paper key pair is accepted for IEX GET and for the paper account.

The scanner previously always loaded `ALPACA_API_KEY_ID` / `ALPACA_API_SECRET_KEY`. PaperBroker correctly continued to load only `ALPACA_PAPER_API_KEY_ID` / `ALPACA_PAPER_SECRET_KEY`. There was no explicit way to use the working paper pair for market-data GET without silently mixing credential roles.

## 2. Explicit credential selection

Market-data credential source is now explicit:

- Default: `market_data` using `ALPACA_API_KEY_ID` / `ALPACA_API_SECRET_KEY`
- Opt-in: `ALPACA_MARKET_DATA_CREDENTIAL_SOURCE=paper` or CLI `--credential-source paper`
- Paper selection uses `ALPACA_PAPER_API_KEY_ID` / `ALPACA_PAPER_SECRET_KEY` for IEX GET only
- Unknown source values fail closed with `credential_source_rejected`
- Missing selected credentials fail closed with `missing_credentials`
- The unused pair is never substituted after a 401 or a missing value

PaperBroker still reads only the paper credential pair. Market-data keys are not used for paper account access or order submission. Paper keys selected for market data are not used to submit orders.

`.env` was not changed. Live recovery verification used a process-only CLI overlay.

## 3. Connectivity verification

Read-only diagnostic:

```text
GET https://data.alpaca.markets/v2/stocks/bars
symbols=TSLA timeframe=1Day feed=iex
```

Default source:

```text
npx tsx scripts/trader-alpaca-auth.ts
```

- Credential source: `market_data`
- HTTP status: 401
- Error: `auth_rejected`
- Candle count: 0

Explicit paper source:

```text
npx tsx scripts/trader-alpaca-auth.ts --credential-source paper --scan
```

- Credential source: `paper`
- HTTP status: 200
- Provider: `alpaca_iex`
- Feed: `iex`
- Symbol: TSLA
- Timeframe: 1Day
- Diagnostic candle count: 13
- Error: none

The diagnostic prints no API keys, secrets, authorization headers, or account identifiers. Requests were GET only.

## 4. Scanner result

After the paper-source diagnostic succeeded, the existing 20-symbol watchlist was scanned with the same explicit credential source.

- Symbols scanned: 20/20
- Individual failures: none
- Completed daily candles per symbol: 83
- Feed: `iex`
- Completed-candle filtering, pagination, retry, and rate-limit handling were unchanged
- Scanner strategy rules and thresholds were unchanged
- Yahoo was not used
- Scan status: `NO_SETUP_FOUND`
- Setups: 0

Authenticated market data with no setup is reported as `NO_SETUP_FOUND`, not as an authentication failure.

Default scanner, dashboard, and PaperReadiness processes still use the market-data key pair unless the credential source is explicitly set to `paper`. Because `.env` was not modified, those default paths still fail closed with `auth_rejected`.

## 5. Tests

`npx vitest run tests/trader-alpaca-auth.test.ts`  
Result: 1 file, 16 tests, 16 passed, 0 failed. Exit code 0.

Covered:

- default market-data credential selection
- explicit paper-key selection for market-data GET only
- missing credentials
- HTTP 401 and other API failures
- no silent fallback
- no credential or header leakage in logs
- PaperBroker still uses its own credential source
- no order submission calls
- scanner watchlist retrieval and `NO_SETUP_FOUND`

Related regressions:

`npx vitest run tests/trader-alpaca-auth.test.ts tests/trader-paperreadiness.test.ts tests/trader-papervalidation.test.ts tests/trader-paperbroker.test.ts tests/trader-scanner.test.ts tests/trader-scanner-provider.test.ts tests/trader-scanner-iex-activation.test.ts tests/trader-scanner-acceptance.test.ts tests/stock-data-foundation.test.ts`  
Result: 9 files, 152 tests, 152 passed, 0 failed. Exit code 0.

- `npx tsc --noEmit` exited 0
- `npm run build` exited 0

## 6. Safety confirmation

- Actual Alpaca requests were GET only
- No paper or live order was submitted
- PaperBroker submission remains disabled
- `orderAuthorized` remains false
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false
- Live trading was not enabled
- Forex/OANDA code and state were not changed
- Real trading budget was not changed
- `.env` and credentials were not modified
- Old Forex or Demo data was not deleted

## 7. Remaining blockers

- Default market-data keys are still rejected with HTTP 401
- `.env` still selects the default `market_data` source, so dashboard and PaperReadiness live paths remain blocked unless the source is explicitly set to `paper`
- Live scanner with the paper source found no setup (`NO_SETUP_FOUND`)
- `trader/config.json` still has no trading budget
- PaperBroker submission remains disabled, as required
- This phase does not start Phase 51 and does not authorize a paper trade

## 8. Files

Created:

- `src/trader-alpaca-auth/errors.ts`
- `src/trader-alpaca-auth/types.ts`
- `src/trader-alpaca-auth/diagnose.ts`
- `src/trader-alpaca-auth/scan.ts`
- `src/trader-alpaca-auth/run.ts`
- `src/trader-alpaca-auth/report.ts`
- `src/trader-alpaca-auth/cli.ts`
- `src/trader-alpaca-auth/index.ts`
- `scripts/trader-alpaca-auth.ts`
- `tests/trader-alpaca-auth.test.ts`
- `PHASE_50_ALPACA_AUTH_RECOVERY_REPORT.md`

Modified:

- `src/stocks/config/alpaca.ts`
- `src/trader-scanner/provider/select.ts`
- `.env.example`
