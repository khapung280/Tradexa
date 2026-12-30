# OANDA Practice quote freshness diagnostic

Diagnostic window: 2026-12-20 22:12–22:13 UTC.  
Scope: explain why Practice EUR/USD pricing GETs failed the existing 15-second freshness requirement.  
No fix was implemented. The 15-second threshold was not relaxed. No spread cap was added. No candles were collected. No order was submitted. Credential values are omitted.

## 1. Observed failures under diagnosis

| Check | Request clock | OANDA `prices[0].time` | Calculated age | Official result |
| --- | --- | --- | --- | --- |
| First availability recheck | 2026-12-20 22:09:46.266 UTC | 2026-12-20 22:09:29.458252336 UTC | 16808 ms | `stale_quote` |
| Fresh-quote retry | 2026-12-20 22:11:10.921 UTC | 2026-12-20 22:10:50.336803315 UTC | 20585 ms | `stale_quote` |

Both payloads had `tradeable: true`. Both ages were computed as local request-start time minus the truncated OANDA quote time. Both exceeded `QUOTE_MAX_AGE_MS = 15000`.

## 2. Pricing GET implementation

Relevant files:

- `src/oanda/practicePricing.ts`
- `src/jforex/conversion.ts`
- `src/oanda/practiceRisk.ts`
- `src/oanda/client.ts`

`readPracticeEurUsdPrice()` builds GET `/v3/accounts/{id}/pricing?instruments=EUR_USD` on `https://api-fxpractice.oanda.com`. Headers are `Authorization` and `Accept: application/json`. Unlike the candle client, this pricing request does not send `Accept-Datetime-Format: RFC3339`. The returned timestamps in this diagnostic were still RFC3339 UTC strings ending in `Z`, so that header difference did not cause the failures.

The function accepts a caller-supplied `nowMs`. It does not read the clock itself. After HTTP 200 and JSON parse, it calls `parsePracticeEurUsdPrice(body, input.nowMs, displayPrecision)`.

The two failed checks captured `nowMs` with `Date.now()` immediately before the GET. That is request-start time, not response-receipt time.

## 3. Timestamp parsing and freshness calculation

`quoteTimeMs()` in `src/oanda/practicePricing.ts`:

1. Requires an RFC3339 UTC string matching `YYYY-MM-DDTHH:MM:SS[.fraction]Z`
2. Truncates a 1–9 digit fraction to milliseconds
3. Parses with `Date.parse`

Example from this diagnostic:

- Raw: `2026-12-20T22:12:08.020978001Z`
- Normalized: `2026-12-20T22:12:08.020Z`
- Parsed: `1797804728020`

Truncation changes age by less than 1 ms. It cannot create a 16–20 second error.

`parsePracticeEurUsdPrice()` then applies:

```text
if quoteObservedAtMs > nowMs OR nowMs - quoteObservedAtMs > 15000
  -> stale_quote
```

`classifyPracticeObservation()` in `src/oanda/practiceRisk.ts` uses the same 15-second window.

Age is therefore:

```text
ageMs = caller nowMs - truncated OANDA prices[0].time
```

## 4. Which clocks are compared

| Clock | Used by current parser? | Role in the failed checks |
| --- | --- | --- |
| OANDA `prices[0].time` | yes | quote observation time |
| Local system UTC (`Date.now()`) | yes, as caller `nowMs` | comparison clock |
| Request start time | yes, in the two failed scripts | `nowMs` was captured before GET |
| Response receipt time | no | not used by the parser |
| OANDA HTTP `Date` header | no | diagnostic only |
| Windows local Nepal time | no | process uses UTC epoch milliseconds |

The parser compares OANDA server quote time with local UTC. It does not compare against response receipt time or the HTTP `Date` header.

Using response receipt instead of request start would make the measured age larger by the request latency, about 0.4–0.6 seconds here. That change would not turn these stale quotes into fresh ones.

## 5. Clock, timezone, latency, precision, and cache checks

### Windows clock

Timezone: Nepal Standard Time, UTC+05:45. Node `Date.now()` is UTC epoch milliseconds, so the +05:45 local offset is not applied to quote age.

`w32tm /query /status` reported last successful sync at 21-Dec-26 3:27:32 AM local, source `time.windows.com`. `w32tm /stripchart` offsets:

| Source | Samples |
| --- | --- |
| time.windows.com | -0.069 s, -0.066 s, -0.068 s |
| time.google.com | -0.075 s, -0.075 s, -0.071 s |

Local UTC is about 70 ms behind NTP. That is far smaller than 15 seconds and cannot explain `stale_quote`.

HTTP `Date` comparison during the diagnostic:

| Host | Local start minus `Date` |
| --- | --- |
| api-fxpractice.oanda.com | 630 ms |
| www.google.com | 715 ms |
| OANDA pricing GET 1 | 118 ms |
| OANDA pricing GET 2 | 512 ms |

HTTP `Date` has 1-second resolution. Local UTC and OANDA server time agree within that resolution.

### Timezone parsing

Returned quote times ended in `Z`. `quoteTimeMs()` accepted them. No local-time or offset-less timestamp was present. No UTC/timezone parse error was found.

### Request latency

| GET | Latency |
| --- | --- |
| Diagnostic pricing GET 1 | 391 ms |
| Diagnostic pricing GET 2 | 475 ms |
| Follow-up pricing GET | 637 ms |

Latency is well below 15 seconds. The failed quotes were already more than 15 seconds old at request start.

### Cached or delayed pricing responses

Diagnostic pricing GETs, 3 seconds apart:

| Field | GET at 22:12:24 UTC | GET at 22:12:27 UTC |
| --- | --- | --- |
| HTTP status | 200 | 200 |
| HTTP `Date` | 22:12:24 GMT | 22:12:27 GMT |
| `Cache-Control` | absent | absent |
| `Age` | absent | absent |
| Bid / ask | 1.06695 / 1.06758 | 1.06695 / 1.06758 |
| Quote `time` | 22:12:08.020978001Z | 22:12:08.020978001Z |
| Age at request start | 16098 ms | 19492 ms |
| Quote time minus HTTP `Date` | -15980 ms | -18980 ms |
| Parser result | `stale_quote` | `stale_quote` |

`quoteTimeAdvancedMs` across those two GETs was `0`. The HTTP response clock advanced. The pricing snapshot did not.

A follow-up GET at 22:13:20.886 UTC returned a new snapshot:

| Field | Value |
| --- | --- |
| HTTP `Date` | 22:13:21 GMT |
| Bid / ask | 1.06693 / 1.06759 |
| Quote `time` | 22:13:19.115257431Z |
| Age at request start | 1771 ms |
| Parser result | accepted, `ageMs: 1771` |

The same parser and 15-second rule accepted a later quote. The earlier failures were caused by the returned OANDA quote timestamp, not by a permanent parser or clock defect.

## 6. Whether quote age is calculated correctly

Yes. Recalculation of the two reported failures matches the recorded ages:

```text
22:09:46.266 - 22:09:29.458 = 16.808 s
22:11:10.921 - 22:10:50.336 = 20.585 s
```

The diagnostic ages also match:

```text
22:12:24.118 - 22:12:08.020 = 16.098 s
22:12:27.512 - 22:12:08.020 = 19.492 s
22:13:20.886 - 22:13:19.115 = 1.771 s
```

The arithmetic, UTC parsing, and 15-second comparison are correct.

## 7. Exact source of `stale_quote`

`parsePracticeEurUsdPrice()` in `src/oanda/practicePricing.ts` returned `stale_quote` because:

```text
nowMs - quoteObservedAtMs > 15000
```

`quoteObservedAtMs` came from OANDA `prices[0].time`.  
`nowMs` came from local UTC at request start.

The OANDA quote timestamp was already 16.8 s and 20.6 s behind local UTC, and the diagnostic snapshots were 16.0 s and 19.0 s behind OANDA’s own HTTP `Date` header. Windows clock offset, timezone parsing, request latency, and millisecond truncation are not the source.

The Practice pricing GET intermittently returned a tradeable snapshot whose `time` was older than 15 seconds. Consecutive GETs can repeat that same snapshot. A later GET returned a current snapshot and passed the same freshness rule.

## 8. Smallest safe corrective action

Do not implement this in the current phase.

Keep `QUOTE_MAX_AGE_MS = 15000`. Do not substitute the HTTP `Date` header for `prices[0].time`. Do not treat a repeated stale snapshot as fresh.

The smallest safe operational action is a bounded pricing retry: issue another read-only Practice EUR/USD pricing GET until `readPracticeEurUsdPrice()` accepts a quote whose OANDA `time` is at most 15 seconds old. The follow-up GET in this diagnostic shows that such a quote can be accepted without changing the threshold.

A later code change may capture `nowMs` at response receipt rather than request start. That would measure age more strictly. It is not required to explain or clear the observed `stale_quote` results.

## 9. Safety

| Item | Status |
| --- | --- |
| Freshness threshold | unchanged, 15 seconds |
| Spread cap | not added |
| Candle collection | not run |
| OANDA ledger | unchanged, last write 2026-12-18 14:05:55 UTC |
| Demo database | unchanged |
| Provider / cutover | unchanged |
| Emergency halt | not cleared |
| Order execution | not enabled |
| Fix implemented | no |

This phase stops after the report.
