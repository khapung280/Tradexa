# Phase 10 Stage 1.9 — pre-trade safety gate

`validateDemoPreflight` checks a hypothetical EURUSD demo plan. Every result has `orderAuthorized: false`, `executionAvailable: false`, and `status: NOT_AUTHORIZED`. The function is not wired to the decision engine, the dashboard, or an order call.

## Broker UI observations

The user read these figures on the JForex DEMO New Order panel for the CHF account. They are observations from that panel, not constants in the estimator.

| EURUSD units | Normal margin CHF | Weekend margin CHF |
| ---: | ---: | ---: |
| 1,000 | 9 | 18 |
| 10,000 | 92 | 185 |
| 100,000 | 923 | 1,846 |

The earlier untimed note for 100,000 units on the weekend was 1,845. The figure supplied for this stage is 1,846. Neither number is stored in `marginEstimate.ts` or `preflight.ts`. A fresh quote can produce a different estimate. `brokerVerifiedMargin` stays false.

## Amount grid

Documented API and strategy-wiki facts:

- `submitOrder` amount is in millions.
- The EURUSD minimum is 1,000 EUR, submitted as `0.001`.
- The documented order step is one EUR. The wiki examples are 1,001 units as `0.001001` and 1,234 units as `0.001234`.
- A fractional unit is rejected. Tradexa does not apply the wiki's example of rounding `0.00123456789` to 1,235.

`getTradeAmountIncrement()` returned 1 on the DEMO instrument. API 2.13.99 does not document that getter's unit. The preflight still reports `getterIncrementUnit: "UNKNOWN"` and `brokerAcceptedAmount: false`. Whole amounts at or above 1,000 EUR use the documented grid, not the getter. The older position-plan status `SIZE_INCREMENT_UNKNOWN` remains on that plan when a caller has not verified the getter. It is not a rejection of a whole-unit amount in the preflight.

## Risk

Phase 4 is unchanged. The cap is still 2% and 2 lots. The CHF pip value is `10 USD × USDCHF ask`. Missing equity is not treated as zero. Spread is added only when the caller selects `add_adverse_spread`; `included_in_stop` does not add it again. Slippage is added when supplied. Commission is a stated CHF amount per lot. A null cost leaves the risk result incomplete.

## Margin and policy

The estimate is `units × EURUSD ask × USDCHF ask / leverage`. It is shown only when the EURUSD and USDCHF quotes are fresh, the account currency is CHF, the caller marks the leverage inputs verified, and the amount is on the documented grid. Weekend or unknown holding uses the weekend estimate. The source label is `ESTIMATED_NORMAL_MARGIN` or `ESTIMATED_WEEKEND_MARGIN`. Confidence is `estimated`.

On 2026-11-20 the user approved a safety factor of 2 and a maximum projected utilization of 25% for DEMO planning and testing only. `validateDemoPreflight` uses that pair when the two inputs are omitted. A different pair is `MARGIN_POLICY_NOT_APPROVED`. The approval does not make margin broker-confirmed, and it does not change `orderAuthorized`, `executionAvailable`, or `status`. The record is in `docs/phase-10/demo-risk-policy.md`.

## Stops and targets

A stop and a target need positive pip distances. When prices are supplied, each price has to be positive and divisible by 0.1 pip. For a buy, the stop is below the entry and the target is above it. For a sell, the sides are reversed. The check does not send either price.

## Validation

- `npm test`: 38 files, 373 tests passed.
- `npx tsc --noEmit` and `npm run build`: passed.
- Adapter `StageOneTest`: 9 tests, 0 failures on the repeated run. One earlier attempt missed the disconnect line because `start` returns when the first terminal status arrives.
- Downloader `mvn -DskipTests compile`: passed. Its tests were not run.
- Protected hashes unchanged. `READY` is `ready=YES`. `.env` was not modified.
- The new tests are in `tests/jforex-preflight.test.ts`.
- No order path was added. Nothing was committed.

## Blockers

- The desktop figures are not a formula, and the estimate is not broker-confirmed.
- The amount getter's unit is still unknown.
- The factor of 2 and the 25% utilization limit are not approved.
- The result cannot be executed. Stage 2 is not ready.
