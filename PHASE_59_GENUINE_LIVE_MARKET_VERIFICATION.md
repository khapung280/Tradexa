# Phase 59: Genuine Live Market Verification

## 1. Final status

**WAITING_FOR_GENUINE_SETUP**

Live data, the Paper account snapshot, the Risk input files and reconciliation all worked during an open US session. The scanner found no setup in any of the 20 symbols, so Entry, Exit, TimeMachine, Budget and Risk did not run on a live candidate. PaperValidation returned BLOCK. None of these is counted as a pass.

## 2. Execution date and session

Tuesday 2026-12-29. Regular session, no holiday, no early close.

| Pass | New York time | Session |
| --- | --- | --- |
| 1 | 09:46:00 | regular, open |
| 2 | 10:00:20 | regular, open |
| 3 | 10:15:20 | regular, open |

Closed-market runs (Sunday night and Tuesday premarket) were used only to check the tooling. They are not live evidence.

## 3. Provider and feed

- Provider `alpaca_iex`, feed `iex`, Paper credentials. No SIP, Yahoo, fixture or simulated data.
- 20/20 allowlisted symbols scanned in every pass.
- Latest completed daily candle: 2026-12-28.

| Pass | Monitor bars | Quotes in `trader/prices.json` |
| --- | --- | --- |
| 1 | 19 live, 1 delayed (HD, 14:44Z bar) | 20/20 fresh |
| 2 | 20 live | 20/20 fresh |
| 3 | 19 live, 1 delayed (DIS, 15:13Z bar) | 20/20 fresh |

The default market-data keys were rejected (`auth_rejected`) in the premarket check. The monitor used the Paper keys by explicit selection, not by silent fallback.

## 4. Account environment and snapshot

Alpaca Paper, status ACTIVE. Read again in each pass, and identical each time:

- Cash $100,000, equity $100,000, buying power $200,000
- 0 positions, 0 open orders
- Allocated budget $10,000 (unchanged)

## 5. Scanner results

`NO_SETUP_FOUND`, 0 candidates, in all three passes. Rejections were identical each time:

| Setup | Rejections |
| --- | --- |
| Breakout | 18 no breakout, 1 volume unconfirmed, 1 false breakout |
| Bull flag | 17 impulse too weak, 2 flag range invalid, 1 retrace invalid |
| Bear flag | 20 impulse too weak |
| Oversold bounce | 20 RSI not oversold |

The scanner reads completed daily candles only. More passes in this session would see the same candles, so the result cannot change until Tuesday's candle completes.

## 6. Entry and Exit

Not run. Blocked with "skipped because scanner did not pass".

## 7. TimeMachine

Not run, same reason.

## 8. Budget

No position was sized, because there was no candidate. The $10,000 allocation was read correctly.

## 9. Risk

Not run on a live candidate. Its three input files (portfolio, prices, broker state) were written from live data in each pass.

## 10. PaperValidation

**BLOCK** in all three passes: "no scanner setup. Entry was not considered."

Account and reconciliation passed. Buying power, bracket and PaperBroker preparation were skipped because there was no order to check.

## 11. Broker reconciliation

MATCHED with a fresh snapshot in all three passes. Broker and local state both show no orders.

## 12. Errors and root causes

| Problem | Root cause | Result |
| --- | --- | --- |
| Early-close afternoons were treated as open by the live price writer | Hardcoded 16:00 close | Fixed |
| A fresh price could be dropped as future-dated for later candidates | One clock was reused for the whole monitor cycle | Fixed. Found by code review and timing estimates, not seen with a live candidate |
| A live run without a usable price could be sized at the plan's entry price | Budget fell back to the plan entry, and Risk only warned | Fixed. The run now stops at Budget |
| Phase 58 overstated two tests | The writer-to-Risk test used hand-written files, and the TimeMachine credential test only checked a helper | Both now exercise the real code |
| Full test suite failed twice at default parallelism | 11 failures across 6 files, 8 then 3, mostly 5-second timeouts. `jforex-fetch-lock` failed without a timeout message. All six files passed when run serially | Consistent with machine load. No test or timeout was changed |

## 13. Code changes

| File | Change | Why |
| --- | --- | --- |
| `src/trader-risk/inputs.ts` | Uses the real session close time | Handles early-close days |
| `src/trader-market-monitor/cycle.ts` | Each live candidate gets the current clock. Clocks set by the caller are kept | Keeps valid fresh prices usable |
| `src/trader-integration/run.ts` | Live runs stop at Budget without a usable fresh price | Prevents sizing on an old plan price |

Tests changed: `trader-risk-inputs`, `trader-integration`, `trader-market-monitor`, `trader-timemachine`.

No threshold, risk limit, freshness window, budget, credential or Forex/OANDA/JForex file was changed. The third change makes a gate stricter.

## 14. Tests, typecheck and build

- Typecheck: pass
- Build: pass
- Full suite with 3 workers: **167 files, 1,564 tests, all passed**
- Full suite with default workers (`npm test`): failed twice, as described in item 12

The new integration test runs the real live-input writers through Budget and Risk, but with fixture market data and a stubbed network. It is regression coverage, not live evidence.

## 15. Limitations and missing evidence

- No genuine candidate has passed through Entry, Exit, TimeMachine, Budget or Risk in live conditions.
- The two pricing fixes have not been exercised by a live candidate.
- The observation covered 09:46 to 10:16 New York time, not the full session.
- If a candidate is blocked because a price is missing, the monitor treats it as a duplicate on later cycles and does not retry it for that candle. This is safe, but a brief data gap could cost a valid setup. It was left unchanged.
- The default market-data keys are still rejected.

Evidence: `output/phase59/session-observation.json` (live), `output/phase59/session-dry-run-premarket.json` and `output/phase59/phase59-verify.json` (premarket).

## 16. Remaining requirements before Paper Order Submission

1. A genuine scanner candidate from a completed daily candle.
2. That candidate passes Entry, Exit, TimeMachine and Budget on live data.
3. Risk PASS with a fresh price.
4. PaperValidation PASS with reconciliation MATCHED.
5. Explicit authorization from the account owner. Submission is disabled in code and stays that way until then.

## 17. Order confirmation

No order was submitted, modified or cancelled. The account showed 0 open orders and 0 positions in every pass, `trader/orders.json` does not exist, and every execution and authorization flag stayed false. Nothing was committed, pushed or deployed.
