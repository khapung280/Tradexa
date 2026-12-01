# Phase 10 Stage 2 — manual DEMO readiness

Stage 2 is not ready. No order was submitted in the preparation work.

## Candidate

The only size prepared for a later manual order is 1,000 EUR, 0.01 standard lots, API amount `0.001`. Direction, entry, stop, target, risk percent, spread, slippage, commission, and holding horizon are not selected.

## Prerequisites still open

- A fresh DEMO account read at the time of the order, including CHF equity and used margin.
- A fresh EURUSD bid and ask, and a fresh USDCHF ask for the adverse conversion.
- A fresh JForex New Order preview for exactly 1,000 EUR, with both margin figures, both quotes, and policy version `2026-11-20`, all inside the 15-second window.
- Explicit stop, target, risk percent at or below 2%, spread, slippage, and commission. An unknown cost is not treated as zero.
- The approved 2.0 safety factor and 25% utilization ceiling.
- No open broker position or pending order.
- Emergency halt off.
- One parameter-bound authorization for that exact order, used once.
- A real submit path that does not exist yet. The current adapter cannot submit.
- A tested broker-side stop and target. `isGlobal()` false is not that test.
- An actual Dukascopy fill price. A mock fill does not count.

If any of those is missing, the checklist stays `NOT READY`.

## Placeholders

| Item | Value |
| --- | --- |
| Direction | Not selected |
| Entry | Not selected |
| Stop loss | Not selected |
| Take profit | Not selected |
| Risk percent | Not selected |
| Estimated loss | Cannot be calculated |
| Fresh broker preview | Not taken for this order |
| Margin utilization | Not calculated for an unselected order |
| One-time authorization ID | Not issued |

## User decisions required before a separate execution task

- BUY or SELL.
- The stop price, target price, and risk percent.
- Whether spread is already inside the stop, or added on top, plus the slippage in pips and the commission in CHF.
- Whether the order may be held into the weekend.
- A new New Order preview for 1,000 EUR, read at the same time as the EURUSD and USDCHF quotes.
- A separate yes to send that one DEMO order. This document is not that yes.
