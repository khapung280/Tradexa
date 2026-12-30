# PHASE 54.2 — Scanner Quote Freshness Investigation

Observation timestamp: **2026-12-23T16:45:58.059Z** / **2026-12-23 11:45:58 America/New_York**.  
Observation kind: **live open-session read-only scan**. The US cash session was open.  
Scope: investigate why Phase 54.1 marked 16 of 20 symbols `stale_quote` under the scanner 15-second quote rule.  
This phase did not change production code, thresholds, configuration, credentials, `.env`, scanner strategies, or risk limits. No quote timestamp or price was fabricated. No candidate was created. No paper order was submitted. Forex, OANDA, JForex, and Dukascopy were not touched. Nothing was committed or pushed. Phase 54.3 was not started.

Confirmed findings and hypotheses are labeled separately.

## 1. Verdict

**Most `stale_quote` flags on this scan were caused by the scanner freshness calculation, not by missing IEX quotes.**

A fresh production scan recorded **17 of 20** quotes as `stale_quote`. All 20 quotes were returned. All 20 timestamps parsed. Fifteen of those 17 stale flags were quotes whose timestamps were **after the frozen scan-start clock**. Those 15 quotes were 0.59 to 4.13 seconds old at receipt, inside the 15-second rule.

Two symbols, **COST** and **UNH**, were genuinely older than 15 seconds at receipt: 31.51 seconds and 36.45 seconds.

The approved specification remains a 15,000 ms quote-age limit. The 15-second number matches that specification. The live misclassification comes from comparing later quote timestamps with a scan clock frozen at request start, and from treating any timestamp after that frozen clock as stale.

Stock Monitor watchlist `LIVE` / `DELAYED` labels use latest IEX minute-bar timestamps and a 90-second / 180-second window. That is why a watchlist row can show `LIVE` while the scanner records `stale_quote`.

The smallest safe corrective action is identified in section 9. It was not implemented.

## 2. Phase 54.1 starting point

Phase 54.1 scanned at 2026-12-23T16:41:01Z and recorded 16 `stale_quote` issues. Exact scan-time quote ages were not stored then. This phase captured quote timestamps during a new live scan.

Phase 54.1 also recorded that daily evaluation continued after `stale_quote`. That behavior is unchanged. Quote staleness still does not block completed-daily strategy evaluation.

## 3. Implementation inspected

- `src/trader-scanner/provider/alpaca.ts` `getLatestQuote` and `parseQuote`
- `src/trader-scanner/candles.ts` `quoteFreshness`
- `src/trader-scanner/scan.ts` sequential per-symbol quote fetch
- `src/trader-scanner/config.ts` `staleQuoteMaxAgeMs: 15_000`
- `src/web/server.ts` dashboard `nowMs: Date.now()` at request start
- `src/trader-market-monitor/cycle.ts` frozen cycle `nowMs`, 60-second session poll
- `src/trader-market-monitor/watchlist.ts` minute-bar freshness
- Phase 36 acceptance specification
- Phase 52.3 watchlist freshness labels
- Scanner and monitor tests

### Quote provider

Latest quotes are Alpaca IEX GET `/v2/stocks/{symbol}/quotes/latest?feed=iex`. Quotes are not cached. Each symbol is a separate request. Daily candles are cached for the same `nowMs`. The adapter is GET-only.

`parseQuote` reads Alpaca field `t` as `timestampUtc`. Freshness inside the adapter is:

- `unknown` if the timestamp does not parse
- `stale` if `nowMs - stamped > 15_000` or `stamped > nowMs`
- otherwise `fresh`

### Scanner freshness calculation

`runTraderScanner` freezes `nowMs` at scan start. Dashboard requests set that value from `Date.now()` when the HTTP request arrives. The scan then prefetches daily candles and walks the 20 symbols in order. For each symbol it fetches the latest quote and classifies it with `quoteFreshness(quote, input.nowMs, 15_000)`.

`quoteFreshness` returns `stale` when the quote timestamp is after `nowMs`, even if the quote is otherwise current.

`scan.ts` ignores the provider `freshness` field and recomputes from the timestamp and the frozen scan clock. On this observation the provider field and the scanner classification matched on all 20 symbols, because both used the same frozen `nowMs`.

### Timestamp parsing

Alpaca quote timestamps on this scan used UTC with nanoseconds, for example `2026-12-23T16:45:59.048351778Z`. Node `Date.parse` accepted every timestamp and truncated to milliseconds. No parse failure occurred. No timezone conversion was applied beyond UTC `Z`.

### Polling schedule

Stock Monitor session poll interval is 60,000 ms. Dashboard scanner GET uses the request-start clock. This diagnostic scan took 7,664 ms. The first quote request started 1,433 ms after scan `nowMs`. The last quote request ended 7,665 ms after scan `nowMs`.

## 4. Fresh quote observation

| Item | Result |
| --- | --- |
| Observation timestamp | 2026-12-23T16:45:58.059Z |
| New York time | 2026-12-23 11:45:58 Wednesday |
| Session | regular, cash session open |
| Provider / feed | `alpaca_iex` / `iex` |
| Credential source | paper |
| Scan status | `NO_SETUP_FOUND` |
| Symbols scanned | 20 / 20 |
| Quotes returned | 20 / 20 |
| Parse failures | 0 |
| Scanner `stale_quote` | 17 |
| Scanner fresh quotes | 3: MSFT, GOOGL, V |
| Quote timestamp after scan clock | 15 |
| Quote older than 15 s versus scan clock | 2: COST, UNH |
| Quote older than 15 s versus receipt clock | 2: COST, UNH |
| Scan duration | 7,664 ms |
| Orders enabled / execution available | false / false |

Observation timestamp for every row below is the frozen scan clock **2026-12-23T16:45:58.059Z**. Age versus scan clock is the age production used. Age versus receipt is the quote age when that symbol's GET completed.

| Symbol | Quote timestamp UTC | Observation timestamp UTC | Age vs scan clock (s) | Age vs receipt (s) | Scanner classification | Receipt classification |
| --- | --- | --- | ---: | ---: | --- | --- |
| AAPL | 2026-12-23T16:45:59.048351778Z | 2026-12-23T16:45:58.059Z | -0.99 | 0.74 | stale | fresh |
| MSFT | 2026-12-23T16:45:51.344898988Z | 2026-12-23T16:45:58.059Z | 6.72 | 9.28 | fresh | fresh |
| NVDA | 2026-12-23T16:46:00.335368971Z | 2026-12-23T16:45:58.059Z | -2.28 | 0.59 | stale | fresh |
| AMZN | 2026-12-23T16:46:00.373623903Z | 2026-12-23T16:45:58.059Z | -2.31 | 0.82 | stale | fresh |
| GOOGL | 2026-12-23T16:45:55.678526472Z | 2026-12-23T16:45:58.059Z | 2.38 | 5.82 | fresh | fresh |
| META | 2026-12-23T16:46:00.806610842Z | 2026-12-23T16:45:58.059Z | -2.75 | 0.96 | stale | fresh |
| TSLA | 2026-12-23T16:46:00.775814022Z | 2026-12-23T16:45:58.059Z | -2.72 | 1.28 | stale | fresh |
| AVGO | 2026-12-23T16:46:00.96486329Z | 2026-12-23T16:45:58.059Z | -2.90 | 1.37 | stale | fresh |
| COST | 2026-12-23T16:45:31.089927154Z | 2026-12-23T16:45:58.059Z | 26.97 | 31.51 | stale | stale |
| NFLX | 2026-12-23T16:46:01.859715679Z | 2026-12-23T16:45:58.059Z | -3.80 | 1.02 | stale | fresh |
| JPM | 2026-12-23T16:46:02.371017485Z | 2026-12-23T16:45:58.059Z | -4.31 | 0.78 | stale | fresh |
| V | 2026-12-23T16:45:54.788289399Z | 2026-12-23T16:45:58.059Z | 3.27 | 8.63 | fresh | fresh |
| JNJ | 2026-12-23T16:46:02.131752524Z | 2026-12-23T16:45:58.059Z | -4.07 | 1.58 | stale | fresh |
| XOM | 2026-12-23T16:46:02.096979946Z | 2026-12-23T16:45:58.059Z | -4.04 | 1.92 | stale | fresh |
| UNH | 2026-12-23T16:45:27.866372947Z | 2026-12-23T16:45:58.059Z | 30.19 | 36.45 | stale | stale |
| WMT | 2026-12-23T16:46:01.823063123Z | 2026-12-23T16:45:58.059Z | -3.76 | 2.77 | stale | fresh |
| PG | 2026-12-23T16:46:02.858832286Z | 2026-12-23T16:45:58.059Z | -4.80 | 2.05 | stale | fresh |
| HD | 2026-12-23T16:46:01.05424389Z | 2026-12-23T16:45:58.059Z | -2.99 | 4.13 | stale | fresh |
| BAC | 2026-12-23T16:46:04.695622583Z | 2026-12-23T16:45:58.059Z | -6.64 | 0.76 | stale | fresh |
| DIS | 2026-12-23T16:46:04.551422339Z | 2026-12-23T16:45:58.059Z | -6.49 | 1.17 | stale | fresh |

Negative age versus the scan clock means the quote timestamp was after scan start. Production treats that as stale.

A later quote-only snapshot started at 2026-12-23T16:46:05.725Z. Using receipt time, 18 quotes were within 15 seconds and COST / UNH remained older than 15 seconds. Using that snapshot's frozen start clock, 10 later quotes were again marked stale because their timestamps landed after the frozen start. That second snapshot confirms the same clock pattern. It is not the primary 20-symbol scan table.

## 5. Cause determination

| Candidate cause | Result on this scan |
| --- | --- |
| Alpaca IEX quote availability | Quotes were available for all 20 symbols. This did not cause the 17 stale flags. |
| Delayed or missing quote updates | COST and UNH quotes were older than 15 seconds at receipt. The other 18 quotes updated within 15 seconds of receipt. Missing quotes: none. |
| Timestamp parsing or timezone conversion | All 20 timestamps parsed. UTC `Z` timestamps. Nanoseconds truncated to milliseconds. Not the cause. |
| Polling / caching behavior | Quotes are uncached live GETs. Sequential fetching made the scan last 7.7 seconds after a frozen start clock. Caching did not stale the quotes. Scan duration made later quote timestamps fall after the frozen clock. |
| Scanner freshness calculation | Primary cause of 15 of 17 stale flags. Frozen `nowMs` plus `stamped > nowMs` → `stale`. |

### Confirmed primary mechanism

1. Dashboard or diagnostic scan freezes `nowMs` at start.
2. Daily prefetch and sequential quote GETs take several seconds.
3. Alpaca returns current IEX quote timestamps from during those later seconds.
4. Those timestamps are after frozen `nowMs`.
5. `quoteFreshness` classifies `stamped > nowMs` as `stale`.
6. The scanner records `stale_quote` even though receipt-time age is about 1 to 4 seconds.

MSFT, GOOGL, and V stayed fresh because their quote timestamps were still before scan start and within 15 seconds of that start clock.

COST and UNH were stale for a different confirmed reason: their latest IEX quotes were already more than 15 seconds old.

### IEX update frequency

IEX is a single-venue feed. On this scan it still returned a latest quote for every symbol. Most of those quotes were current to within a few seconds of receipt. COST and UNH show that some IEX quotes can remain unchanged for more than 15 seconds during the cash session. That is a real freshness observation for those two names. It does not explain the other 15 stale flags.

## 6. Scanner 15-second rule versus Stock Monitor minute-bar rule

These two surfaces measure different timestamps with different windows.

| Surface | Timestamp used | Live / fresh window | Delayed window | Future timestamp handling |
| --- | --- | --- | --- | --- |
| Scanner quote rule | Latest IEX quote `t` | 15 seconds versus frozen scan `nowMs` | none; older than 15 s is `stale_quote` | timestamp after `nowMs` is stale |
| Watchlist, minute bar present | Latest IEX minute-bar `t` | 90 seconds | 180 seconds | negative age still satisfies `ageMs <= 90_000`, so `LIVE` |
| Watchlist, minute bar absent | Latest IEX quote `t` | 15 seconds | 60 seconds | same age comparison; negative age would still be `LIVE` |

Live Stock Monitor state from the 2026-12-23T16:45:56Z poll, two seconds before this scan:

- Watchlist: 18 `LIVE`, 2 `DELAYED`
- `LIVE` rows used minute-bar timestamp `2026-12-23T16:45:00Z`
- `DELAYED` rows were JNJ and DIS with minute-bar timestamp `2026-12-23T16:44:00Z`
- Age of `16:45:00Z` versus poll clock `16:45:56Z` is 56 seconds, inside the 90-second minute-bar live window
- Age of `16:44:00Z` versus that poll clock is 116 seconds, inside the 180-second delayed window

A later minute-bar GET at 2026-12-23T16:46:33.037Z still returned `16:45:00Z` for 18 symbols and `16:44:00Z` for JNJ and DIS. Versus the original scan clock those bars were 58.06 seconds and 118.06 seconds old. Versus scan start, 18 names would still be watchlist `LIVE` and JNJ / DIS would be `DELAYED`.

That is why classifications differ:

- Scanner asks whether the latest IEX quote is at most 15 seconds old versus scan start, and rejects a quote timestamp after that start.
- Watchlist asks whether the latest IEX minute bar is at most 90 seconds old.
- COST and UNH can be scanner `stale_quote` because their quotes were 27 to 30 seconds old versus scan start, while the watchlist still shows `LIVE` from the 16:45:00Z minute bar.
- AAPL and most other names were scanner `stale_quote` because their current quote timestamps were after scan start, while the watchlist remained `LIVE` from the minute bar.

The watchlist fixture tests that expect `DELAYED` at 30 seconds and `STALE` at 90 seconds run without minute bars, so they exercise the quote fallback windows of 15 / 60 seconds. Live monitoring supplies minute bars, so the displayed watchlist uses 90 / 180 seconds.

## 7. Approved specification

Phase 36 accepted the scanner with:

- Stale quote max age **15,000 ms**
- Stale quotes recorded as `stale_quote`
- Daily scan continued after a stale quote

The current `DEFAULT_TRADER_SCANNER_RULES.staleQuoteMaxAgeMs` is still `15_000`. `STOCK_QUOTE_MAX_AGE_MS` is also `15_000`. The 15-second limit matches the approved specification.

Phase 36 also recorded that 18 of 20 acceptance quotes were stale versus the 15-second window. This investigation shows that a high stale-quote count can be produced by the frozen scan clock even when receipt-time quotes are current. Phase 36 did not store per-symbol quote ages, so that earlier count cannot be reclassified from stored evidence.

The approved 15-second number should stay. The receipt-clock comparison is the part that does not match a real 15-second quote-age check.

## 8. Tests and safety

| Check | Result |
| --- | --- |
| Scanner tests: `trader-scanner`, acceptance, calibration, detection-validation, iex-activation, provider | included below |
| Monitor tests: `trader-monitoring-dashboard`, `trader-market-monitor` | included below |
| Combined run | 8 files, 67 tests passed |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |

Existing tests cover fixture `stale_quote` recording and watchlist LIVE / DELAYED / STALE labels. They do not cover a live quote timestamp that arrives after a frozen scan-start clock.

Production files were not modified. Config hash `src/trader-scanner/config.ts` remains `a9c4926e5e7c2005272dfefa1b4d8ff45d9aa7d4a754773caada3271e6abea84`.

## 9. Smallest safe corrective action

Do not implement this in Phase 54.2.

Keep the approved 15-second quote-age limit. Keep `stale_quote` as a recorded issue. Keep daily evaluation independent of quote freshness.

The smallest safe correction is to classify quote freshness against the clock at quote receipt, not against the frozen scan-start `nowMs`:

1. After `getLatestQuote` returns, compute age from receipt time to the quote timestamp.
2. Mark `stale_quote` only when that receipt-time age is greater than 15,000 ms, or when the timestamp is after receipt time.
3. Keep daily-candle completion and daily freshness on the scan clock.
4. Add a test where scan `nowMs` is earlier than a current quote timestamp, and the quote is still fresh if receipt-time age is within 15 seconds.
5. Leave Stock Monitor minute-bar LIVE / DELAYED windows unchanged.

Do not widen the scanner quote window to 90 seconds to match the watchlist. Those labels measure different data.

COST and UNH would still be `stale_quote` after that correction if their quotes remain older than 15 seconds. That remaining staleness would then be a true IEX quote-age observation.

## 10. Root cause assessment

### Confirmed

- Live scan at 2026-12-23T16:45:58.059Z returned 20/20 IEX quotes.
- 17 quotes were classified `stale_quote` by production.
- 15 of those 17 had timestamps after the frozen scan clock and receipt-time ages of 0.59 to 4.13 seconds.
- COST receipt-time age was 31.51 seconds. UNH receipt-time age was 36.45 seconds.
- Timestamp parsing succeeded for every quote.
- Quotes are fetched live and sequentially. The scan lasted 7.664 seconds.
- Watchlist `LIVE` on the nearby monitor poll used minute bars and a 90-second window.
- The 15-second rule matches Phase 36. The frozen-clock comparison is what over-flags current quotes.

### Hypotheses, not confirmed

- Phase 54.1's 16 stale quotes likely included the same frozen-clock effect. Scan-time ages were not stored then, so that earlier mix cannot be counted exactly.
- COST and UNH quote gaps may recur because IEX is a single venue. This scan confirms only that those two quotes were older than 15 seconds at this observation.

## 11. Safety confirmation

- Production code, thresholds, configuration, credentials, and `.env` were not changed.
- Scanner strategies and risk limits were not changed.
- Quote timestamps and prices in this report are observed values.
- No candidate was created. No paper order was submitted.
- Forex, OANDA, JForex, and Dukascopy were not touched.
- No commit or push was made.
- Phase 54.3 was not started.
