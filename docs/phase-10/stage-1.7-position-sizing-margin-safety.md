# Phase 10 Stage 1.7 — CHF position sizing and margin safety

This stage adds a read-only calculation. It does not submit an order, create a position, or send a stop or target. The plan function always returns `orderAuthorized: false` and the status `NOT_AUTHORIZED`. It is not imported by the Phase 9 decision engine or the dashboard.

No new DEMO login was made for this stage. The margin figures below are either the user's earlier New Order preview or arithmetic on prices supplied to the tests. They are not a new broker confirmation.

## User-supplied JForex observations

The user read the official Dukascopy JForex DEMO New Order preview for EURUSD. The account currency was CHF and the equity shown was CHF 10,000. The preview time was not recorded. The spread on that view was about 0.3–0.4 pips.

| Standard lots | Amount in EUR | Normal margin CHF | Weekend margin CHF |
| --- | ---: | ---: | ---: |
| 0.01 | 1,000 | 9 | 18 |
| 0.10 | 10,000 | 92 | 185 |
| 1.00 | 100,000 | 923 | 1,845 |

These six numbers are calibration references. They are not constants in `src/jforex/marginEstimate.ts` or `src/jforex/positionPlan.ts`.

The same account had previously reported DEMO, `isGlobal()` false, account leverage 100, over-weekend leverage 50, and currency CHF. Those leverage numbers are inputs to the estimate. The code does not assume that 100 and 50 remain the account's leverage.

## Estimated margin and its units

API 2.13.99 still has no method for the required margin of a proposed order. `assessRequiredMargin` in `src/jforex/margin.ts` still returns unknown. The new function does not change that.

`estimateEurusdMargin` uses this candidate, and only when every input is present:

- EURUSD notional in USD = base units × EURUSD ask
- Notional in CHF = that USD notional × USDCHF ask
- `ESTIMATED_NORMAL_MARGIN` = CHF notional / normal leverage
- `ESTIMATED_WEEKEND_MARGIN` = CHF notional / weekend leverage

The ask is the higher side of a valid quote, and it is the adverse side for converting a USD amount into CHF. A missing, stale, future, crossed, or non-positive price, a missing timestamp, the wrong instrument, a non-JForex source, or a leverage that is not a positive finite number returns `UNKNOWN`. The result is marked `brokerVerified: false`. It is never labeled broker-verified margin.

A quote is fresh for 15 seconds from both the broker timestamp and the local receipt time. A timestamp more than 2 seconds in the future is rejected. Historical, BiQuote, and backtest prices are the wrong source and are rejected.

## Comparison with the preview

The formula is not claimed to be Dukascopy's calculator. The preview and a tradable quote were not captured at the same time, so an exact franc match is not required.

One check uses a test price whose ask product is 0.9225. That product is not stored in the production code. Unrounded margin for 1,000, 10,000, and 100,000 EUR is 9.225, 92.25, and 922.5 at leverage 100, and 18.45, 184.5, and 1,845 at leverage 50. Rounding half up to the nearest franc gives 9, 92, 923, 18, 185, and 1,845. The 1-lot weekend figure is exact. The 0.10-lot weekend figure rounds up from 184.5, so it is not twice the rounded normal figure of 92. A different price produces a different estimate and is not forced back to 9, 92, or 923.

At a full lot, a 0.4 pip difference in the EURUSD price changes the CHF notional by `100000 × 0.00004 × USDCHF`. At a conversion near 0.84 and leverage 100, that is about CHF 0.03, which is smaller than the one-franc preview rounding.

## CHF risk and pip value

Phase 4 is unchanged. For EURUSD, one pip on one standard lot is `100,000 × 0.0001 = 10 USD`. In a CHF account the plan multiplies that by the fresh USDCHF ask:

`CHF pip value per standard lot = 10 × USDCHF ask`

The same rate is passed to `calculateRisk`. When spread is already inside the stop and commission and slippage are zero, the plan's lot size matches Phase 4. The 2% risk cap and the 2-lot cap are still the Phase 4 limits. Neither cap was raised.

The risk budget is `equity × risk percent / 100`. Missing or non-positive equity stays missing. It is not treated as zero. The theoretical size is `risk budget / ((stop pips + extra pips) × CHF pip value + commission)`.

## USDCHF conversion

The accepted direction is USD to CHF: the USDCHF symbol, whose price is CHF per one USD. The plan uses the ask. A median or bid can be carried on the quote, but it is not the rate used for risk or for the margin estimate. An inverted symbol such as CHFUSD is rejected as the wrong direction. The code does not invent the inverse.

## Execution costs

The caller states the cost assumptions. A missing spread treatment, slippage, or commission leaves the risk estimate incomplete and removes `RISK_VALID`.

- `included_in_stop`: the stop distance already contains the spread, so the spread is not added again. Slippage, when supplied, is still added.
- `add_adverse_spread`: the supplied spread in pips is added to the stop distance, and so is slippage.
- Commission is a CHF amount per standard lot for the round trip. It is added to the CHF loss per lot. It is not converted again.

Zero is a stated assumption. Null means the cost is unknown.

## Amount limits

The verified minimum is 0.01 standard lots, which is 1,000 EUR and JForex API amount 0.001. A smaller theoretical size is `SIZE_BELOW_MINIMUM`.

`getTradeAmountIncrement()` returned 1 on the connected instrument, and the API text does not say whether that 1 is a contract, a base unit, or a lot. The plan therefore defaults to `SIZE_INCREMENT_UNKNOWN` and does not publish a final amount. A final amount is rounded down only when the caller explicitly says the increment unit has been verified and supplies the contract minimum, increment, and amount per contract. This stage does not treat the SDK default as that proof.

## Margin policy

`evaluateMarginPolicy` is pure and is not wired to an order path.

`projected used margin = current used margin + safety factor × estimated margin`

`projected utilization = projected used margin / current equity × 100`

This utilization is Tradexa's estimate. It is not Dukascopy's use of leverage, and the credit line is not an input. The safety factor must be at least 1. The maximum utilization must be supplied. If either policy value, the equity, the used margin, or the estimate is missing, the status is `MARGIN_POLICY_FAIL`.

An intraday horizon uses the normal estimate. A weekend horizon uses the weekend estimate. An unknown horizon uses the larger of the two, which is the weekend estimate when the weekend leverage is lower.

## Statuses

`calculateDemoPositionPlan` can report `RISK_VALID`, `MARGIN_ESTIMATED`, `MARGIN_POLICY_PASS`, `MARGIN_POLICY_FAIL`, `DATA_STALE`, `CONVERSION_INVALID`, `SIZE_BELOW_MINIMUM`, `SIZE_INCREMENT_UNKNOWN`, `RISK_EXCEEDS_LIMIT`, `ACCOUNT_UNVERIFIED`, and `NOT_AUTHORIZED`.

`NOT_AUTHORIZED` is always present. A risk pass and a margin pass do not authorize an order. An unverified account remains unverified even when the arithmetic succeeds.

## Validation

- `npm test`: 36 files, 347 tests passed.
- `npx tsc --noEmit`: passed.
- `npm run build`: passed.
- Adapter `StageOneTest`: 9 tests, 0 failures, 0 errors.
- Downloader `mvn -DskipTests compile`: passed. The downloader test suite was not run.
- No order path was added, and nothing was committed.

## Tests

`tests/jforex-position-plan.test.ts` covers 0.01, 0.10, and 1.00 lot scaling, both leverages, a changed price and conversion, missing and invalid leverage, the wrong conversion instrument, a stale quote, an invalid or crossed price, a non-JForex source, and the rounding comparison above. Policy tests cover missing equity, a missing safety factor, a missing utilization limit, and used margin that already consumes the allowance.

Risk tests cover 0.5%, 1%, 1.5%, and 2%, extra spread, slippage, commission, a missing cost, an invalid stop, the lot cap, the minimum size, an unverified increment, and a verified increment that rounds 0.015 lots down to 0.01. Combined tests cover risk passing while margin fails, margin passing while risk fails, both passing on an unverified account, a stale EURUSD quote, a stale USDCHF quote, the wrong conversion direction, a missing policy, and crowded exposure.

The production estimate does not contain the preview francs or the 0.9225 product. The test file is the only place those display figures are expected.

## Remaining blockers

- The estimate is not the margin the New Order panel would confirm for the same quote.
- The trade-amount increment unit is still undocumented, so a plan does not by itself produce a broker amount.
- No approved margin-safety factor or utilization limit is stored. Absent policy stays closed.
- The account leverage and weekend leverage must be read again before a later plan is treated as current. The values 100 and 50 are not permanent.
- Nothing in this stage authorizes Stage 2 or an order.
