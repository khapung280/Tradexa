# Phase 10 Stage 1.5 — EURUSD specification and CHF risk audit

This audit reads instrument metadata and checks the existing risk formula. It does not submit, change, cancel, or close an order. Phase 4 formulas were not changed.

The mocked conversion tests below are separate from the one real DEMO read on 2026-11-20.

## Real broker read

The adapter logged in once, read-only, then disconnected. The desktop session was not logged out.

| Check | Result |
| --- | --- |
| Connection | PASS |
| Account type | DEMO |
| `isGlobal()` | FALSE |
| Currency | CHF |
| Equity | 10000, status `valid`, fresh |
| Previous end-of-day balance | 10000. This is not treated as equity, even though the two numbers match in this snapshot. |
| Used margin | 0 CHF, the current used margin |
| Leverage | 100 |
| Required margin for a new order | Unavailable. This API has no preview method that does not create an order. Free margin was not invented. |
| Order authorized | false |

The subscribed EURUSD instrument was tradable, and the snapshot was taken after a tick.

| Field | Method | Live value | Unit from the installed API |
| --- | --- | --- | --- |
| Tradable | `Instrument.isTradable()` | true | Boolean. False when the instrument is not subscribed. |
| Minimum amount | `getMinTradeAmount()` | 1000 | Contracts. Documented on `IFinancialInstrument`. |
| Increment | `getTradeAmountIncrement()` | 1 | Not documented. Same numeric family as the minimum on this read. |
| Maximum amount | `Instrument.getMaxTradeAmount()` | 500000000 | Not documented. Exposed on `Instrument`, not on `IFinancialInstrument`. |
| Pip price | `getPipValue()` | 0.0001 | Price size stored for EURUSD. Not a money amount. |
| Pip scale | `getPipScale()` | 4 | Decimal places of one pip. |
| Tick scale | `getTickScale()` | 5 | Decimal places of the tick size. |
| Primary currency | `getPrimaryJFCurrency()` | EUR | Currency code. |
| Secondary currency | `getSecondaryJFCurrency()` | USD | Currency code. |
| Amount per contract | `getAmountPerContract()` | 1 | Not documented. |
| Leverage use | `getLeverageUse()` | 100 | Not documented. The private field is named `marginUse`. This is not required margin. |
| USD to CHF rate | `JFUtils.getRate(USD, CHF)` | 0.84134 | Median of bid and ask. |
| Pip cost | `JFUtils.convertPipToCurrency(EURUSD, CHF)` | 0.000084134 | Unrounded. See the scale check below. |

These trade amounts match the SDK constructor defaults. The source says those defaults may change after subscription. On this account, after subscription and a tick, they had not changed.

`0.0001 * 0.84134 = 0.000084134`. The pip-cost method returned the instrument pip price converted into CHF, which is the cost of one pip on one base unit when amount per contract is 1. It is not the value of one pip on a standard lot.

Phase 4's per-lot value is `100000 * 0.0001 * 0.84134 = 8.4134` CHF. That is the one-unit pip cost multiplied by 100,000. Using the raw pip-cost figure as a per-lot value would size a position about 100,000 times too large.

## Static specification and account limits

`Instrument.EURUSD` is created with pip price 0.0001 and pip scale 4. Tick scale is pip scale plus one. The forex defaults in the constructor are minimum 1000, maximum 500,000,000, increment 1, and amount per contract 1. Those four amount fields are marked as overridable after subscription. The pip scales are not marked that way.

The live read is the account-specific result. It matched the defaults, and the instrument was tradable. The JNLP URL is not the source of these numbers.

Order amount is a different unit. The installed `IEngine.submitOrder` documentation describes amount in millions of the base currency: 0.001 is 1,000 EUR and 0.1 is 100,000 EUR. The conversion tests use integer base units:

- 0.01 standard lot = 1,000 base units = API amount 0.001
- 0.1 standard lot = 10,000 base units = API amount 0.01
- 1 standard lot = 100,000 base units = API amount 0.1

With the live minimum of 1000 contracts and amount per contract 1, 0.001 lot is below the minimum and is rejected. An amount that is not a multiple of the increment is rejected. `NaN`, infinity, zero, and negative values are rejected. The tests assert that 0.01 lot does not become API amount 0.01 or 0.1.

## CHF and Phase 4

`calculateRisk` was not modified.

EURUSD is a known pair. Its quote currency is USD, pip size is 0.0001, and one standard lot is 100,000 units. CHF is not the quote currency, so a conversion rate is required. A missing rate returns `conversion_required` and no position size. A zero, negative, or non-finite rate returns `invalid_conversion_rate`. USD and CHF are not treated as the same currency.

When the supplied rate is CHF per 1 USD, the risk amount is `balance * riskPercent / 100` in CHF, and the per-lot pip value is 10 USD multiplied by that rate. The existing maximum of 2 lots and 2 percent risk still reject oversized results.

Phase 4 does not calculate used margin, free margin, or required margin. The broker's current used margin is a separate read. There is no safe required-margin call that avoids an order.

`ICurrencyConverter` is exposed on `IIndicatorContext`, not on the strategy `IContext`. The strategy path used here is `IContext.getUtils()`: `getRate` and `convertPipToCurrency`. Both were available on this read. A missing rate still fail-closes inside Phase 4 because the formula does not fetch the rate itself.

## Stop loss and take profit

`isGlobal()` is false, so the global-account ban on broker-side stop loss and take profit does not apply. `IOrder.setStopLossPrice` and `setTakeProfitPrice` exist. `IEngine` rejects a stop or target price that is not divisible by 0.1 pip. For this EURUSD instrument, one pip is 0.0001 and the tick scale is 5, so 0.1 pip is 0.00001.

No stop or target was sent. Stage 3 is technically possible on this account and is not tested.

## Tests

Java `StageOneTest`: 9 tests, 0 failures. The two new tests cover the SDK default metadata and the integer lot conversion. They do not log in.

TypeScript `tests/jforex-amount.test.ts` covers the same conversion cases. `tests/risk.test.ts` covers the CHF fail-closed path and the lot cap. Those tests use supplied rates, not the live 0.84134 quote.

## Stage 2

Not ready. The minimum size and the CHF pip scale are known, and no order method was added. Required margin for a new order is unknown, and Phase 4 will not size CHF until a caller supplies the USD-to-CHF rate. This audit does not authorize an order.
