# PHASE 55 — Post-Fix Live Scanner Observation

Observation window: **2026-12-23T16:54:32.303Z** through **2026-12-23T17:01:30Z** / **11:54:32–12:01:30 America/New_York**.  
Observation kind: **live open-session completed-daily scan**. The US cash session was open.  
Scope: verify that the Phase 54.3 receipt-time quote freshness correction remained stable during live US market monitoring, and observe genuine scanner candidates without changing production strategy behavior.  
This phase did not change strategy thresholds, scanner rules, budget, risk, Alpaca credentials, `.env`, Forex, OANDA, JForex, or Dukascopy modules. No synthetic candidate was created. No paper order was authorized or submitted. Nothing was committed or pushed. No later phase was started.

Confirmed findings and hypotheses are labeled separately.

## 1. Verdict

**Classification: No setup found.**

The production scanner scanned all 20 watchlist symbols and all four strategies on every live poll. Valid setups: **0**. Monitor status: **`NO_SETUP_FOUND`**. Reason: `no genuine scanner setup. No candidate was manufactured.`

The Phase 54.3 receipt-time freshness correction remained in use. Live `stale_quote` counts stayed in the range **0–2**. Remaining stale quotes were genuine IEX ages greater than 15 seconds at receipt, mainly UNH and HD. No quote timestamp was later than receipt.

Because no genuine setup appeared:

- Candidate detected but blocked: **not observed**
- Candidate ready for explicit paper authorization: **not observed**
- Entry, Exit, TimeMachine, Budget, Risk, and PaperValidation handoffs: **not exercised**

## 2. Phase 54.3 implementation inspected

Inspected:

- `PHASE_54_3_QUOTE_FRESHNESS_FIX.md`
- `src/trader-scanner/scan.ts`, `candles.ts`, `config.ts`, `dashboard.ts`
- `src/trader-scanner/provider/alpaca.ts`
- `src/trader-market-monitor/cycle.ts`, `watchlist.ts`, `health.ts`, `dashboard.ts`
- `src/web/api.ts`, `src/web/server.ts`, `src/web/public/app.js`
- `tests/trader-scanner.test.ts` and related scanner/monitor tests

Confirmed production behavior:

1. After each quote response, the scanner captures `receivedAtMs = (input.quoteClockMs ?? Date.now)()`.
2. Quote age is `receiptTime - quoteTimestamp`.
3. `staleQuoteMaxAgeMs` remains **15,000**.
4. Scan-start `nowMs` is still used for daily-candle fetch, completion, and daily freshness.
5. A timestamp after receipt is stale. An invalid or missing timestamp on a returned quote is not fresh.
6. Daily scanning continues after `stale_quote`.
7. The Alpaca adapter stamps provider quote freshness with `Date.now()` at parse time.

Dashboard GET `/api/trader-scanner` and the market-monitor cycle both call `runTraderScanner` without injecting `quoteClockMs`, so production uses `Date.now()` at receipt.

Strategy and rule hashes still match Phase 36 / Phase 54.3:

| File | SHA-256 |
| --- | --- |
| `src/trader-scanner/config.ts` | `a9c4926e5e7c2005272dfefa1b4d8ff45d9aa7d4a754773caada3271e6abea84` |
| `src/trader-scanner/strategies/breakout.ts` | `9b1769a09d8d405ac36d38068006fd02862d752b2a14eb10c8b0b086a62fea90` |
| `src/trader-scanner/strategies/flag.ts` | `ac0795c5de815698ced07f80a8853b5f7aec67ebd2805713d763a2db5fd91f80` |
| `src/trader-scanner/strategies/oversoldBounce.ts` | `f436433abfd8df484f29e5bb3e395f49bcdedd29e6d49c14c4f5fb62631a9cff` |

Approved rules observed unchanged: minDailyBars 30, breakoutLookback 20, breakoutRelativeVolume 1.5, flagPoleBars 10, flagBars 5, flagMinImpulsePct 8, flagMaxRangePct 6, flagMaxRetracePct 50, rsiPeriod 14, rsiOversold 30, staleDailyMaxAgeMs 4 days, staleQuoteMaxAgeMs 15_000, includeEtfs false.

Watchlist freshness remains a separate window: minute-bar LIVE 90s / DELAYED 180s; quote fallback LIVE 15s / DELAYED 60s.

## 3. Dashboard confirmation

The dashboard was running at `http://127.0.0.1:8787`. GET `/api/trader-scanner` and GET `/api/trader-market-monitor` returned HTTP 200 on every poll.

During this observation the previous dashboard process pid 38904 stopped. A replacement dashboard started at **2026-12-23T16:58:07Z**. Monitor lock owner became dashboard pid **14032** at **2026-12-23T16:58:10Z**. The replacement process loaded current `src/web/server.ts` through `tsx`, including the Phase 54.3 scanner. This phase did not restart the dashboard.

Live UI confirmation after that restart:

- Trader scanner page at **2026-12-23T17:00:42.726Z**: Provider Alpaca, feed iex, credential source paper, symbols scanned 20, valid setups 0, scan status `NO_SETUP_FOUND`, latest completed candle `2026-12-22T05:00:00.000Z`, freshness `fresh`. Strategy counts matched the live polls. No scan-issues line was shown on that refresh. Orders false. Execution false.
- Stock monitor page at **2026-12-23T17:01:25 ET**: session regular, cash open true, worker running, status No setup found, candidate alerts `No genuine candidate is recorded. No example candidate is shown.` Orders false. Submission enabled false. Order authorized false.

Safety flags remained false: `ordersEnabled`, `executionAvailable`, `orderAuthorized`, `submissionEnabled`. `TRADER_PAPER_ORDER_SUBMISSION_ENABLED` remains `false`. Approved paper budget remains `$10,000` in `trader/config.json`.

## 4. Live poll summary

Five independent production scans were taken while the cash session was open. Each poll also read the dashboard scanner and monitor. All 20 symbols were scanned. All 80 evaluations ran. Daily freshness was `fresh`. Latest completed candle was `2026-12-22T05:00:00.000Z`. Valid setups were 0. Candidates were 0.

| Poll | Observation UTC | NY time | Dashboard `stale_quote` | Independent scan `stale_quote` | Independent stale symbols | Monitor status | Watchlist LIVE / DELAYED / STALE |
| --- | --- | --- | ---: | ---: | --- | --- | --- |
| 1 | 2026-12-23T16:54:32.303Z | 11:54:32 | 2 | 2 | UNH, HD | `NO_SETUP_FOUND` | 17 / 0 / 3 |
| 2 | 2026-12-23T16:55:59.564Z | 11:55:59 | 0 | 1 | HD | `NO_SETUP_FOUND` | 17 / 1 / 2 |
| 3 | 2026-12-23T16:57:11.145Z | 11:57:11 | 2 | 1 | UNH | `NO_SETUP_FOUND` | 18 / 0 / 2 |
| 4 | 2026-12-23T16:58:14.894Z | 11:58:14 | 1 | 2 | UNH, HD | `NO_SETUP_FOUND` | 19 / 1 / 0 |
| 5 | 2026-12-23T16:59:31.981Z | 11:59:31 | 1 | 2 | UNH, HD | `NO_SETUP_FOUND` | 16 / 3 / 1 |

Dashboard and independent-scan stale symbols can differ because the two scans are sequential, not simultaneous. Both used the production receipt-time rule.

A later dashboard scanner refresh at **2026-12-23T17:00:42.726Z** again scanned 20/20 with `NO_SETUP_FOUND`. A later monitor read at **2026-12-23T17:01:30Z** remained `NO_SETUP_FOUND` with 20 symbols scanned and 0 candidates. That monitor poll recorded the stale-quote error text, so at least one quote was stale on that worker cycle.

Phase 54.3 before-fix live count was 19 `stale_quote`. This observation did not return to that pattern.

## 5. Quote age at receipt

Independent scans captured receipt time immediately after each quote response. Age is receipt time minus quote timestamp. No timestamp was after receipt on any poll.

Fresh quotes on the five independent scans had receipt ages from **0.59s to 8.12s**. Every remaining stale quote was older than 15 seconds at receipt.

### Poll 1 receipt ages

| Symbol | Quote timestamp UTC | Receipt UTC | Age at receipt (s) | Classification |
| --- | --- | --- | ---: | --- |
| AAPL | 2026-12-23T16:54:39.007429753Z | 2026-12-23T16:54:40.999Z | 1.99 | fresh |
| MSFT | 2026-12-23T16:54:39.733384837Z | 2026-12-23T16:54:41.809Z | 2.08 | fresh |
| NVDA | 2026-12-23T16:54:41.341018045Z | 2026-12-23T16:54:42.078Z | 0.74 | fresh |
| AMZN | 2026-12-23T16:54:41.096586699Z | 2026-12-23T16:54:42.391Z | 1.30 | fresh |
| GOOGL | 2026-12-23T16:54:41.419851562Z | 2026-12-23T16:54:42.674Z | 1.26 | fresh |
| META | 2026-12-23T16:54:41.403587628Z | 2026-12-23T16:54:42.948Z | 1.55 | fresh |
| TSLA | 2026-12-23T16:54:41.530471116Z | 2026-12-23T16:54:43.216Z | 1.69 | fresh |
| AVGO | 2026-12-23T16:54:40.852016825Z | 2026-12-23T16:54:43.483Z | 2.63 | fresh |
| COST | 2026-12-23T16:54:42.744285707Z | 2026-12-23T16:54:43.758Z | 1.01 | fresh |
| NFLX | 2026-12-23T16:54:43.00165564Z | 2026-12-23T16:54:44.039Z | 1.04 | fresh |
| JPM | 2026-12-23T16:54:40.779235875Z | 2026-12-23T16:54:44.310Z | 3.53 | fresh |
| V | 2026-12-23T16:54:43.984554786Z | 2026-12-23T16:54:44.580Z | 0.60 | fresh |
| JNJ | 2026-12-23T16:54:43.58174598Z | 2026-12-23T16:54:44.848Z | 1.27 | fresh |
| XOM | 2026-12-23T16:54:44.433618558Z | 2026-12-23T16:54:45.120Z | 0.69 | fresh |
| UNH | 2026-12-23T16:54:21.18379837Z | 2026-12-23T16:54:45.385Z | 24.20 | stale |
| WMT | 2026-12-23T16:54:43.274962911Z | 2026-12-23T16:54:45.658Z | 2.38 | fresh |
| PG | 2026-12-23T16:54:45.224933127Z | 2026-12-23T16:54:45.943Z | 0.72 | fresh |
| HD | 2026-12-23T16:54:18.425124249Z | 2026-12-23T16:54:46.241Z | 27.82 | stale |
| BAC | 2026-12-23T16:54:45.863056546Z | 2026-12-23T16:54:46.521Z | 0.66 | fresh |
| DIS | 2026-12-23T16:54:45.647388641Z | 2026-12-23T16:54:46.789Z | 1.14 | fresh |

### Poll 2 receipt ages

| Symbol | Quote timestamp UTC | Receipt UTC | Age at receipt (s) | Classification |
| --- | --- | --- | ---: | --- |
| AAPL | 2026-12-23T16:56:07.993320029Z | 2026-12-23T16:56:09.915Z | 1.92 | fresh |
| MSFT | 2026-12-23T16:56:09.348534687Z | 2026-12-23T16:56:10.752Z | 1.40 | fresh |
| NVDA | 2026-12-23T16:56:10.355583572Z | 2026-12-23T16:56:11.025Z | 0.67 | fresh |
| AMZN | 2026-12-23T16:56:08.423386012Z | 2026-12-23T16:56:11.301Z | 2.88 | fresh |
| GOOGL | 2026-12-23T16:56:09.696167732Z | 2026-12-23T16:56:11.567Z | 1.87 | fresh |
| META | 2026-12-23T16:56:03.739157955Z | 2026-12-23T16:56:11.862Z | 8.12 | fresh |
| TSLA | 2026-12-23T16:56:11.287405431Z | 2026-12-23T16:56:12.137Z | 0.85 | fresh |
| AVGO | 2026-12-23T16:56:08.219712606Z | 2026-12-23T16:56:12.409Z | 4.19 | fresh |
| COST | 2026-12-23T16:56:08.329862937Z | 2026-12-23T16:56:12.674Z | 4.35 | fresh |
| NFLX | 2026-12-23T16:56:09.680938924Z | 2026-12-23T16:56:12.948Z | 3.27 | fresh |
| JPM | 2026-12-23T16:56:11.822062164Z | 2026-12-23T16:56:13.244Z | 1.42 | fresh |
| V | 2026-12-23T16:56:10.546005275Z | 2026-12-23T16:56:13.524Z | 2.98 | fresh |
| JNJ | 2026-12-23T16:56:08.700286522Z | 2026-12-23T16:56:13.815Z | 5.12 | fresh |
| XOM | 2026-12-23T16:56:13.342476162Z | 2026-12-23T16:56:14.105Z | 0.76 | fresh |
| UNH | 2026-12-23T16:56:13.065623169Z | 2026-12-23T16:56:14.375Z | 1.31 | fresh |
| WMT | 2026-12-23T16:56:13.62658646Z | 2026-12-23T16:56:14.645Z | 1.02 | fresh |
| PG | 2026-12-23T16:56:14.029993625Z | 2026-12-23T16:56:14.949Z | 0.92 | fresh |
| HD | 2026-12-23T16:55:57.000804998Z | 2026-12-23T16:56:15.224Z | 18.22 | stale |
| BAC | 2026-12-23T16:56:13.987579398Z | 2026-12-23T16:56:15.488Z | 1.50 | fresh |
| DIS | 2026-12-23T16:56:14.631588304Z | 2026-12-23T16:56:15.763Z | 1.13 | fresh |

### Poll 3 receipt ages

| Symbol | Quote timestamp UTC | Receipt UTC | Age at receipt (s) | Classification |
| --- | --- | --- | ---: | --- |
| AAPL | 2026-12-23T16:57:19.524728444Z | 2026-12-23T16:57:20.351Z | 0.83 | fresh |
| MSFT | 2026-12-23T16:57:19.997685921Z | 2026-12-23T16:57:21.222Z | 1.23 | fresh |
| NVDA | 2026-12-23T16:57:20.879023052Z | 2026-12-23T16:57:21.492Z | 0.61 | fresh |
| AMZN | 2026-12-23T16:57:20.763395987Z | 2026-12-23T16:57:21.763Z | 1.00 | fresh |
| GOOGL | 2026-12-23T16:57:20.56918243Z | 2026-12-23T16:57:22.024Z | 1.46 | fresh |
| META | 2026-12-23T16:57:21.08540048Z | 2026-12-23T16:57:22.307Z | 1.22 | fresh |
| TSLA | 2026-12-23T16:57:21.551116622Z | 2026-12-23T16:57:22.573Z | 1.02 | fresh |
| AVGO | 2026-12-23T16:57:22.003439645Z | 2026-12-23T16:57:22.855Z | 0.85 | fresh |
| COST | 2026-12-23T16:57:21.23935148Z | 2026-12-23T16:57:23.120Z | 1.88 | fresh |
| NFLX | 2026-12-23T16:57:22.403041075Z | 2026-12-23T16:57:23.403Z | 1.00 | fresh |
| JPM | 2026-12-23T16:57:21.265151611Z | 2026-12-23T16:57:23.673Z | 2.41 | fresh |
| V | 2026-12-23T16:57:22.653358886Z | 2026-12-23T16:57:23.948Z | 1.30 | fresh |
| JNJ | 2026-12-23T16:57:23.104267177Z | 2026-12-23T16:57:24.214Z | 1.11 | fresh |
| XOM | 2026-12-23T16:57:23.240391146Z | 2026-12-23T16:57:24.494Z | 1.25 | fresh |
| UNH | 2026-12-23T16:57:00.006040399Z | 2026-12-23T16:57:24.766Z | 24.76 | stale |
| WMT | 2026-12-23T16:57:22.736784954Z | 2026-12-23T16:57:25.040Z | 2.30 | fresh |
| PG | 2026-12-23T16:57:23.608205922Z | 2026-12-23T16:57:25.318Z | 1.71 | fresh |
| HD | 2026-12-23T16:57:17.975560059Z | 2026-12-23T16:57:25.594Z | 7.62 | fresh |
| BAC | 2026-12-23T16:57:25.191803063Z | 2026-12-23T16:57:25.882Z | 0.69 | fresh |
| DIS | 2026-12-23T16:57:22.630248029Z | 2026-12-23T16:57:26.161Z | 3.53 | fresh |

### Poll 4 receipt ages

| Symbol | Quote timestamp UTC | Receipt UTC | Age at receipt (s) | Classification |
| --- | --- | --- | ---: | --- |
| AAPL | 2026-12-23T16:58:21.429275796Z | 2026-12-23T16:58:23.573Z | 2.14 | fresh |
| MSFT | 2026-12-23T16:58:21.287075019Z | 2026-12-23T16:58:24.405Z | 3.12 | fresh |
| NVDA | 2026-12-23T16:58:24.024240771Z | 2026-12-23T16:58:24.674Z | 0.65 | fresh |
| AMZN | 2026-12-23T16:58:23.96721928Z | 2026-12-23T16:58:24.948Z | 0.98 | fresh |
| GOOGL | 2026-12-23T16:58:24.43120423Z | 2026-12-23T16:58:25.212Z | 0.78 | fresh |
| META | 2026-12-23T16:58:22.544528112Z | 2026-12-23T16:58:25.485Z | 2.94 | fresh |
| TSLA | 2026-12-23T16:58:25.08656074Z | 2026-12-23T16:58:25.771Z | 0.69 | fresh |
| AVGO | 2026-12-23T16:58:23.731670975Z | 2026-12-23T16:58:26.055Z | 2.32 | fresh |
| COST | 2026-12-23T16:58:25.339102272Z | 2026-12-23T16:58:26.318Z | 0.98 | fresh |
| NFLX | 2026-12-23T16:58:25.618804293Z | 2026-12-23T16:58:26.593Z | 0.98 | fresh |
| JPM | 2026-12-23T16:58:26.271377978Z | 2026-12-23T16:58:26.861Z | 0.59 | fresh |
| V | 2026-12-23T16:58:25.619334767Z | 2026-12-23T16:58:27.138Z | 1.52 | fresh |
| JNJ | 2026-12-23T16:58:25.041679037Z | 2026-12-23T16:58:27.399Z | 2.36 | fresh |
| XOM | 2026-12-23T16:58:27.015081664Z | 2026-12-23T16:58:27.683Z | 0.67 | fresh |
| UNH | 2026-12-23T16:57:28.00617988Z | 2026-12-23T16:58:27.978Z | 59.97 | stale |
| WMT | 2026-12-23T16:58:25.201069938Z | 2026-12-23T16:58:28.248Z | 3.05 | fresh |
| PG | 2026-12-23T16:58:26.920425072Z | 2026-12-23T16:58:28.511Z | 1.59 | fresh |
| HD | 2026-12-23T16:58:06.306910334Z | 2026-12-23T16:58:28.786Z | 22.48 | stale |
| BAC | 2026-12-23T16:58:28.284469327Z | 2026-12-23T16:58:29.053Z | 0.77 | fresh |
| DIS | 2026-12-23T16:58:28.126257143Z | 2026-12-23T16:58:29.338Z | 1.21 | fresh |

### Poll 5 receipt ages

| Symbol | Quote timestamp UTC | Receipt UTC | Age at receipt (s) | Classification |
| --- | --- | --- | ---: | --- |
| AAPL | 2026-12-23T16:59:40.387021666Z | 2026-12-23T16:59:42.037Z | 1.65 | fresh |
| MSFT | 2026-12-23T16:59:41.221840701Z | 2026-12-23T16:59:42.843Z | 1.62 | fresh |
| NVDA | 2026-12-23T16:59:42.43351874Z | 2026-12-23T16:59:43.125Z | 0.69 | fresh |
| AMZN | 2026-12-23T16:59:42.722813886Z | 2026-12-23T16:59:43.390Z | 0.67 | fresh |
| GOOGL | 2026-12-23T16:59:42.849863618Z | 2026-12-23T16:59:43.665Z | 0.82 | fresh |
| META | 2026-12-23T16:59:42.795622015Z | 2026-12-23T16:59:43.936Z | 1.14 | fresh |
| TSLA | 2026-12-23T16:59:43.541345191Z | 2026-12-23T16:59:44.202Z | 0.66 | fresh |
| AVGO | 2026-12-23T16:59:41.223586276Z | 2026-12-23T16:59:44.469Z | 3.25 | fresh |
| COST | 2026-12-23T16:59:44.112174042Z | 2026-12-23T16:59:44.773Z | 0.66 | fresh |
| NFLX | 2026-12-23T16:59:42.596274955Z | 2026-12-23T16:59:45.072Z | 2.48 | fresh |
| JPM | 2026-12-23T16:59:41.838955341Z | 2026-12-23T16:59:45.353Z | 3.52 | fresh |
| V | 2026-12-23T16:59:44.771871502Z | 2026-12-23T16:59:45.627Z | 0.86 | fresh |
| JNJ | 2026-12-23T16:59:45.083688916Z | 2026-12-23T16:59:45.897Z | 0.81 | fresh |
| XOM | 2026-12-23T16:59:45.311606081Z | 2026-12-23T16:59:46.162Z | 0.85 | fresh |
| UNH | 2026-12-23T16:59:26.924204076Z | 2026-12-23T16:59:46.446Z | 19.52 | stale |
| WMT | 2026-12-23T16:59:46.015481721Z | 2026-12-23T16:59:46.710Z | 0.70 | fresh |
| PG | 2026-12-23T16:59:44.012204154Z | 2026-12-23T16:59:46.977Z | 2.97 | fresh |
| HD | 2026-12-23T16:59:19.215881503Z | 2026-12-23T16:59:47.246Z | 28.03 | stale |
| BAC | 2026-12-23T16:59:46.221519078Z | 2026-12-23T16:59:47.514Z | 1.29 | fresh |
| DIS | 2026-12-23T16:59:45.493040732Z | 2026-12-23T16:59:47.779Z | 2.29 | fresh |

## 6. Daily candle freshness

On every poll, scanner daily freshness was `fresh`. Latest completed candle was `2026-12-22T05:00:00.000Z`. All 80 monitor scanner rows used that completed-candle timestamp. Incomplete current-session daily bars were not treated as completed.

No `stale_data`, `missing_volume`, provider, or authentication issue code appeared on the independent scans. The only live scan issue code was `stale_quote`.

## 7. Strategy evaluation results

The four strategies were evaluated on all 20 symbols on every poll. Matched setups: **0**. The 80 rejection rows were identical across polls 1–5.

Aggregate rejection counts, unchanged on every poll and on the 17:00:42Z dashboard refresh:

| Strategy | Scanned | Setups | Rejected | Rejection reasons |
| --- | ---: | ---: | ---: | --- |
| breakout | 20 | 0 | 20 | `no_breakout` 17, `false_breakout` 2, `relative_volume_unconfirmed` 1 |
| bull_flag | 20 | 0 | 20 | `impulse_too_weak` 20 |
| bear_flag | 20 | 0 | 20 | `impulse_too_weak` 13, `flag_range_invalid` 7 |
| oversold_bounce | 20 | 0 | 20 | `rsi_not_oversold` 20 |

Per-symbol results:

| Symbol | Breakout | Bull Flag | Bear Flag | Oversold Bounce |
| --- | --- | --- | --- | --- |
| AAPL | `no_breakout` | `impulse_too_weak` | `impulse_too_weak` | `rsi_not_oversold` |
| MSFT | `no_breakout` | `impulse_too_weak` | `flag_range_invalid` | `rsi_not_oversold` |
| NVDA | `no_breakout` | `impulse_too_weak` | `flag_range_invalid` | `rsi_not_oversold` |
| AMZN | `relative_volume_unconfirmed` | `impulse_too_weak` | `impulse_too_weak` | `rsi_not_oversold` |
| GOOGL | `no_breakout` | `impulse_too_weak` | `flag_range_invalid` | `rsi_not_oversold` |
| META | `false_breakout` | `impulse_too_weak` | `impulse_too_weak` | `rsi_not_oversold` |
| TSLA | `no_breakout` | `impulse_too_weak` | `flag_range_invalid` | `rsi_not_oversold` |
| AVGO | `no_breakout` | `impulse_too_weak` | `impulse_too_weak` | `rsi_not_oversold` |
| COST | `no_breakout` | `impulse_too_weak` | `impulse_too_weak` | `rsi_not_oversold` |
| NFLX | `false_breakout` | `impulse_too_weak` | `impulse_too_weak` | `rsi_not_oversold` |
| JPM | `no_breakout` | `impulse_too_weak` | `flag_range_invalid` | `rsi_not_oversold` |
| V | `no_breakout` | `impulse_too_weak` | `impulse_too_weak` | `rsi_not_oversold` |
| JNJ | `no_breakout` | `impulse_too_weak` | `impulse_too_weak` | `rsi_not_oversold` |
| XOM | `no_breakout` | `impulse_too_weak` | `flag_range_invalid` | `rsi_not_oversold` |
| UNH | `no_breakout` | `impulse_too_weak` | `impulse_too_weak` | `rsi_not_oversold` |
| WMT | `no_breakout` | `impulse_too_weak` | `impulse_too_weak` | `rsi_not_oversold` |
| PG | `no_breakout` | `impulse_too_weak` | `impulse_too_weak` | `rsi_not_oversold` |
| HD | `no_breakout` | `impulse_too_weak` | `impulse_too_weak` | `rsi_not_oversold` |
| BAC | `no_breakout` | `impulse_too_weak` | `flag_range_invalid` | `rsi_not_oversold` |
| DIS | `no_breakout` | `impulse_too_weak` | `impulse_too_weak` | `rsi_not_oversold` |

These are genuine strategy rejections under the unchanged thresholds. `stale_quote` did not convert the scan into `DATA_UNAVAILABLE` and did not manufacture a setup.

## 8. Watchlist tracking

All 20 symbols remained on the monitor watchlist. Scanner status on the watchlist was Rejected for every symbol. Setup and entry fields were empty.

Watchlist LIVE/DELAYED/STALE uses the separate minute-bar window and is not the scanner 15-second quote rule. Confirmed examples:

- Poll 3: UNH watchlist was LIVE from the 16:55Z minute bar while the independent scanner quote for UNH was stale at 24.76s.
- Poll 5: HD watchlist was LIVE from the 16:58Z minute bar while the independent scanner quote for HD was stale at 28.03s.
- Poll 1 watchlist STALE: COST 16:45Z, UNH 16:50Z, HD 16:51Z.
- Poll 5 watchlist: COST STALE 16:56Z; JNJ, UNH, and PG DELAYED.

AAPL 1-minute chart GET during poll 4 returned HTTP 200, status LIVE, 148 bars, last completed candle `2026-12-23T16:57:00Z`, with the forming 16:58Z candle not treated as completed. Orders and submission remained false.

## 9. Candidate classification

| Required distinction | Result |
| --- | --- |
| No setup found | **Yes.** Scan `NO_SETUP_FOUND`. Monitor `NO_SETUP_FOUND`. Valid setups 0. |
| Candidate detected but blocked | **No.** Candidate count 0. Candidate history 0. |
| Candidate ready for explicit paper authorization | **No.** Status never became `READY_FOR_EXPLICIT_PAPER_AUTHORIZATION`. |

No genuine scanner setup appeared, so the existing Entry, Exit, TimeMachine, Budget, Risk, and PaperValidation handoffs were not entered. No order was authorized or submitted.

## 10. Monitoring and data-quality observations

Confirmed:

1. Remaining scanner `stale_quote` issues were genuine receipt ages above 15 seconds, mainly UNH and HD. They were intermittent. UNH was fresh on poll 2. HD was fresh on poll 3.
2. Monitor health stayed `ok` and the worker stayed running. Successful polls continued at about 60-second intervals, including after the 16:58:10Z worker restart.
3. The monitor recorded `The latest quote is stale. Completed daily candles were still scanned.` on several polls, including 16:55:13Z, 16:56:13Z, 16:57:13Z, 16:58:10Z, and 17:01:10Z. Status remained `NO_SETUP_FOUND`.
4. Dashboard restart during the window: previous worker pid 38904 was no longer alive. The replacement worker recorded an interruption and restart at 16:58:10Z. Poll 4, taken at 16:58:14Z, still showed last monitor poll 16:57:13Z because the new worker had only just started.
5. The stock-monitor UI can show `Stale monitoring data` while worker health is `ok`. At 17:01:22Z the banner was present, last successful market-data time was 17:00:10Z, and JNJ watchlist freshness was STALE. Production monitor health treats any open-session watchlist `STALE` row as `data_stale`. A later read at 17:01:30Z had `data_stale` false after the 17:01:10Z poll.
6. Watchlist minute-bar DELAYED/STALE rows are a separate data-quality observation from scanner quote freshness.

Hypothesis, not confirmed: UNH and HD IEX latest-quote timestamps sometimes lag more than 15 seconds during the open session. This observation recorded the lag. It did not isolate whether the lag is IEX print sparsity, feed delay, or request timing.

No missing-candle, invalid-candle, rate-limit, or authentication failure was observed on the independent scans.

## 11. Tests and build

| Check | Result |
| --- | --- |
| `tests/trader-scanner.test.ts`, `tests/trader-scanner-acceptance.test.ts`, `tests/trader-scanner-calibration.test.ts`, `tests/trader-scanner-detection-validation.test.ts`, `tests/trader-scanner-iex-activation.test.ts`, `tests/trader-scanner-provider.test.ts`, `tests/trader-market-monitor.test.ts`, `tests/trader-monitoring-dashboard.test.ts` | 8 files, 67 tests passed |
| `tests/dashboard.test.ts` and `tests/dashboard-localhost-only.test.ts`, run with scanner/monitor files | included in a 5-file / 46-test pass |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |

An earlier combined monitor/dashboard test run in this phase had 4 chart failures with `overlayLiveTrade is not defined`. Immediate re-run of the monitor and monitoring-dashboard tests passed. The later 8-file run also passed. That first failure is recorded as unconfirmed after re-run.

## 12. Safety confirmation

- Strategy thresholds and scanner rules were not changed.
- Budget and risk configuration were not changed.
- No synthetic candidate was created.
- No paper order was authorized or submitted.
- `.env` and credentials were not modified.
- Forex, OANDA, JForex, and Dukascopy were not touched.
- No commit or push was made.
- No later phase was started.
