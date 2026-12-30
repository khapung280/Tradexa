# PHASE 54.3 — Scanner Quote Freshness Clock Reference Fix

Scope: implement the confirmed Phase 54.2 quote-freshness clock bug in the production Trader-Scanner.  
The approved 15,000 ms quote-age limit was not changed. Strategy rules, risk limits, budget, credentials, `.env`, Forex, OANDA, JForex, and Dukascopy were not changed. No candidate was fabricated. No paper order was submitted. Nothing was committed or pushed. No later phase was started.

## 1. Result

**The scanner now classifies quote freshness from the quote receipt clock.**

A quote whose timestamp is later than scan start, but still within 15 seconds of receipt, is fresh. A quote older than 15 seconds at receipt remains `stale_quote`. Invalid and genuinely future-dated timestamps are not treated as fresh.

Live before/after:

| Observation | Timestamp UTC | Symbols scanned | Evaluations | `stale_quote` count |
| --- | --- | ---: | ---: | ---: |
| Before fix | 2026-12-23T16:50:10.428Z | 20 | 80 | 19 |
| After fix, production scan | 2026-12-23T16:51:00.014Z | 20 | 80 | 1 |
| After fix, restarted dashboard | 2026-12-23T16:51:56.700Z | 20 | 80 | 0 |

The remaining after-fix stale quote was UNH, receipt-time age 28.51 seconds. That is a genuine quote older than 15 seconds.

## 2. Root cause

The scanner froze `nowMs` at scan start. It then fetched daily candles and 20 sequential quotes. Later quote timestamps were often newer than that frozen clock. Production treated `timestamp > scanStart` as stale, so current quotes were labeled `stale_quote`.

Phase 54.2 confirmed this. The pre-fix scan in this phase reproduced it: 19 of 20 quotes were stale versus scan start, while every receipt-time age was under 15 seconds.

## 3. Correction

Files changed:

- `src/trader-scanner/scan.ts`
- `src/trader-scanner/candles.ts`
- `src/trader-scanner/provider/alpaca.ts`
- `tests/trader-scanner.test.ts`

Behavior:

1. After each quote response is received, the scanner captures a receipt timestamp.
2. Quote age is `receiptTime - quoteTimestamp`.
3. The maximum age remains `staleQuoteMaxAgeMs = 15_000`.
4. Scan-start `nowMs` is still used for daily-candle fetch, completion, and daily freshness.
5. A timestamp after receipt is stale. An invalid or missing timestamp on a returned quote is not fresh.
6. Strategy evaluation is unchanged. Daily scanning still continues after `stale_quote`.

The Alpaca adapter also stamps provider quote freshness with `Date.now()` at parse time, so the provider field no longer uses the frozen scan clock.

Tests may inject `quoteClockMs` so receipt time is deterministic. Production uses `Date.now()`.

## 4. Regression coverage

`tests/trader-scanner.test.ts` now covers:

- A quote timestamp later than scan start but earlier than receipt: fresh
- A quote 14 seconds old at receipt: fresh
- A quote 15,001 ms old at receipt: `stale_quote`
- An invalid timestamp: not fresh
- A timestamp after receipt: `stale_quote`
- Strategy rejection reasons unchanged between a fresh later-than-scan quote and a future-dated quote
- Approved threshold remains 15,000 ms

## 5. Before-fix live scan

Observation: **2026-12-23T16:50:10.428Z** / 11:50:10 ET. Cash session open.  
Scan status `NO_SETUP_FOUND`. 20/20 scanned. 80 evaluations. `stale_quote` **19**. Fresh: V only.

| Symbol | Quote timestamp UTC | Receipt UTC | Age vs scan start (s) | Age vs receipt (s) | Pre-fix classification |
| --- | --- | --- | ---: | ---: | --- |
| AAPL | 2026-12-23T16:50:11.113129136Z | 2026-12-23T16:50:12.197Z | -0.68 | 1.08 | stale |
| MSFT | 2026-12-23T16:50:11.562620542Z | 2026-12-23T16:50:13.004Z | -1.13 | 1.44 | stale |
| NVDA | 2026-12-23T16:50:12.501930045Z | 2026-12-23T16:50:13.316Z | -2.07 | 0.82 | stale |
| AMZN | 2026-12-23T16:50:13.008807515Z | 2026-12-23T16:50:13.587Z | -2.58 | 0.58 | stale |
| GOOGL | 2026-12-23T16:50:11.194596205Z | 2026-12-23T16:50:13.880Z | -0.77 | 2.69 | stale |
| META | 2026-12-23T16:50:12.868539601Z | 2026-12-23T16:50:14.149Z | -2.44 | 1.28 | stale |
| TSLA | 2026-12-23T16:50:13.155701865Z | 2026-12-23T16:50:14.489Z | -2.73 | 1.33 | stale |
| AVGO | 2026-12-23T16:50:11.651372831Z | 2026-12-23T16:50:14.754Z | -1.22 | 3.10 | stale |
| COST | 2026-12-23T16:50:13.906026896Z | 2026-12-23T16:50:15.038Z | -3.48 | 1.13 | stale |
| NFLX | 2026-12-23T16:50:14.69950288Z | 2026-12-23T16:50:15.299Z | -4.27 | 0.60 | stale |
| JPM | 2026-12-23T16:50:14.931593171Z | 2026-12-23T16:50:15.572Z | -4.50 | 0.64 | stale |
| V | 2026-12-23T16:50:06.417464132Z | 2026-12-23T16:50:15.837Z | 4.01 | 9.42 | fresh |
| JNJ | 2026-12-23T16:50:14.978966104Z | 2026-12-23T16:50:16.115Z | -4.55 | 1.14 | stale |
| XOM | 2026-12-23T16:50:13.817742712Z | 2026-12-23T16:50:16.386Z | -3.39 | 2.57 | stale |
| UNH | 2026-12-23T16:50:15.970086424Z | 2026-12-23T16:50:16.659Z | -5.54 | 0.69 | stale |
| WMT | 2026-12-23T16:50:16.280771796Z | 2026-12-23T16:50:16.929Z | -5.85 | 0.65 | stale |
| PG | 2026-12-23T16:50:15.931630548Z | 2026-12-23T16:50:17.205Z | -5.50 | 1.27 | stale |
| HD | 2026-12-23T16:50:16.693924884Z | 2026-12-23T16:50:17.471Z | -6.26 | 0.78 | stale |
| BAC | 2026-12-23T16:50:17.154041628Z | 2026-12-23T16:50:17.798Z | -6.73 | 0.64 | stale |
| DIS | 2026-12-23T16:50:17.292608682Z | 2026-12-23T16:50:18.082Z | -6.86 | 0.79 | stale |

Negative age versus scan start means the quote timestamp was after the frozen scan clock. Receipt-time ages were all within 15 seconds. The pre-fix scanner still marked 19 quotes stale.

## 6. After-fix live scan

Observation: **2026-12-23T16:51:00.014Z** / 11:51:00 ET. Cash session open.  
Scan status `NO_SETUP_FOUND`. 20/20 scanned. 80 evaluations. `stale_quote` **1**.

| Symbol | Quote timestamp UTC | Receipt UTC | Age vs scan start (s) | Age vs receipt (s) | After-fix classification |
| --- | --- | --- | ---: | ---: | --- |
| AAPL | 2026-12-23T16:51:01.143833858Z | 2026-12-23T16:51:01.913Z | -1.13 | 0.77 | fresh |
| MSFT | 2026-12-23T16:50:58.580488602Z | 2026-12-23T16:51:02.774Z | 1.43 | 4.19 | fresh |
| NVDA | 2026-12-23T16:51:02.353571538Z | 2026-12-23T16:51:03.047Z | -2.34 | 0.69 | fresh |
| AMZN | 2026-12-23T16:51:02.033820648Z | 2026-12-23T16:51:03.318Z | -2.02 | 1.29 | fresh |
| GOOGL | 2026-12-23T16:51:02.87969619Z | 2026-12-23T16:51:03.589Z | -2.86 | 0.71 | fresh |
| META | 2026-12-23T16:51:03.089153789Z | 2026-12-23T16:51:03.862Z | -3.07 | 0.77 | fresh |
| TSLA | 2026-12-23T16:51:03.105691621Z | 2026-12-23T16:51:04.135Z | -3.09 | 1.03 | fresh |
| AVGO | 2026-12-23T16:51:00.48917383Z | 2026-12-23T16:51:04.404Z | -0.47 | 3.92 | fresh |
| COST | 2026-12-23T16:51:01.987929494Z | 2026-12-23T16:51:04.676Z | -1.97 | 2.69 | fresh |
| NFLX | 2026-12-23T16:51:04.265933264Z | 2026-12-23T16:51:04.953Z | -4.25 | 0.69 | fresh |
| JPM | 2026-12-23T16:51:04.450906354Z | 2026-12-23T16:51:05.219Z | -4.44 | 0.77 | fresh |
| V | 2026-12-23T16:51:00.41945484Z | 2026-12-23T16:51:05.488Z | -0.40 | 5.07 | fresh |
| JNJ | 2026-12-23T16:51:03.416587951Z | 2026-12-23T16:51:05.809Z | -3.40 | 2.39 | fresh |
| XOM | 2026-12-23T16:51:01.50876752Z | 2026-12-23T16:51:06.077Z | -1.49 | 4.57 | fresh |
| UNH | 2026-12-23T16:50:37.860228026Z | 2026-12-23T16:51:06.365Z | 22.15 | 28.51 | stale |
| WMT | 2026-12-23T16:51:05.922681602Z | 2026-12-23T16:51:06.635Z | -5.91 | 0.71 | fresh |
| PG | 2026-12-23T16:51:04.591889405Z | 2026-12-23T16:51:06.936Z | -4.58 | 2.35 | fresh |
| HD | 2026-12-23T16:51:06.489110388Z | 2026-12-23T16:51:07.209Z | -6.47 | 0.72 | fresh |
| BAC | 2026-12-23T16:51:06.392125757Z | 2026-12-23T16:51:07.500Z | -6.38 | 1.11 | fresh |
| DIS | 2026-12-23T16:51:07.052578894Z | 2026-12-23T16:51:07.775Z | -7.04 | 0.72 | fresh |

Eighteen after-fix quotes had timestamps after scan start and were classified fresh because receipt-time age was under 15 seconds. That is the corrected behavior.

UNH remained stale because its receipt-time age was 28.51 seconds.

## 7. Strategy behavior

Before and after scans both evaluated all 20 symbols and all four strategies. Rejection counts were unchanged:

| Strategy | Rejection reasons |
| --- | --- |
| Breakout | `no_breakout` 17, `false_breakout` 2, `relative_volume_unconfirmed` 1 |
| Bull Flag | `impulse_too_weak` 20 |
| Bear Flag | `impulse_too_weak` 13, `flag_range_invalid` 7 |
| Oversold Bounce | `rsi_not_oversold` 20 |

Valid setups remained 0. Scan status remained `NO_SETUP_FOUND`. Latest completed candle remained `2026-12-22T05:00:00.000Z`. Orders and execution remained false.

Strategy file hashes still match Phase 36:

| File | SHA-256 |
| --- | --- |
| `src/trader-scanner/config.ts` | `a9c4926e5e7c2005272dfefa1b4d8ff45d9aa7d4a754773caada3271e6abea84` |
| `src/trader-scanner/strategies/breakout.ts` | `9b1769a09d8d405ac36d38068006fd02862d752b2a14eb10c8b0b086a62fea90` |
| `src/trader-scanner/strategies/flag.ts` | `ac0795c5de815698ced07f80a8853b5f7aec67ebd2805713d763a2db5fd91f80` |
| `src/trader-scanner/strategies/oversoldBounce.ts` | `f436433abfd8df484f29e5bb3e395f49bcdedd29e6d49c14c4f5fb62631a9cff` |

## 8. Tests and build

| Check | Result |
| --- | --- |
| All Trader-Scanner tests | 6 files, 36 tests passed |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |

The running dashboard was restarted so it loaded the corrected scanner. After restart, GET `/api/trader-scanner` at 2026-12-23T16:51:56.700Z scanned 20/20 symbols and recorded 0 `stale_quote` issues.

## 9. Safety confirmation

- The 15-second freshness threshold was not changed.
- Strategy rules, risk limits, and budget were not changed.
- The 90-second watchlist freshness threshold was not used for scanner quotes.
- No candidate was fabricated. No paper order was submitted.
- Credentials and `.env` were not modified.
- Forex, OANDA, JForex, and Dukascopy were not touched.
- No commit or push was made.
- No later phase was started.
