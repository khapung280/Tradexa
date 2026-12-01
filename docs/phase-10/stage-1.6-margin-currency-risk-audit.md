# Phase 10 Stage 1.6 — margin, CHF conversion, and risk audit

This is a read-only audit. No order was submitted. Phase 4's formula was not changed. Mocked tests are separate from the one DEMO read on 2026-11-20.

The earlier conclusion still stands, and it is narrower than it first sounded. API 2.13.99, which matches the public javadoc, has no method that returns the required margin of a proposed order. The desktop New Order panel calculates that figure from the amount and the instrument's leverage. The API does not expose the same calculation, and `getLeverageUse()` has no documented unit. Required margin for 0.01, 0.1, and 1.0 lot is therefore **unknown**, not an estimate.

## Classifications

- **Broker-verified:** a value returned by the connected DEMO session.
- **Documented API or wiki behavior:** a meaning stated by the installed Javadoc or the Dukascopy pages checked for this stage.
- **Documented calculation:** arithmetic that uses a published identity, such as use of leverage = used margin / equity × 100.
- **Indicative estimate:** a figure that depends on a side or formula the broker did not confirm for this purpose.
- **Unknown:** no number is produced.

## Account snapshot

One read-only connection. Account type `DEMO`. Currency `CHF`. `isGlobal()` false. `isConnected()` true. State `OK`, which the Javadoc describes as trading allowed.

| Field | Value | Meaning |
| --- | --- | --- |
| Equity | 10000, fresh, status `valid` | Current equity. The Javadoc says it can be wrong for about 5 seconds after an order change and is refreshed about every 5 seconds. |
| Base equity | 10000 | Equity without open profit/loss. Same staleness warning. |
| Balance | 10000 | Previous end-of-day balance. Not equity, even when the numbers match. |
| Used margin | 0 | Current used margin in CHF. |
| Account leverage | 100 | Contract leverage. The Javadoc says this is usually 100. |
| Use of leverage | 0 | Raw return. See below. |
| Credit line | 1000000 | Javadoc: available credit. This is not free margin. |
| Margin-cut level | 200 | Raw return of `getMarginCutLevel()`. |
| Over-weekend leverage | 50 | Raw return. The Javadoc says the usual value is 30. This account returned 50. |
| EURUSD exposure | 0 filled orders, 0 pending orders, filled API amount 0 | `IEngine.getOrders(EURUSD)` only. No order identifiers were stored. |

Equity was fresh under the existing 10-second limit. Used margin is 0, so the wiki identity `(used margin / equity) × 100` is 0. The raw use-of-leverage value matches that result. A zero reading cannot by itself prove whether the API returns a percent or a ratio. The wiki separately says the displayed use of leverage is a percentage, rounded down, and that 100% means free margin is zero. The margin-cut page says the cut is at 200% use of leverage. The account returned 200, which matches that published threshold. The Javadoc itself does not write the percent sign.

`getCreditLine()` returned 1,000,000. On this flat snapshot that equals equity × account leverage, 10000 × 100. That equality is an observation, not a documented definition. It is not free margin. The wiki identity `used margin = equity - free margin` would point at 10000 when used margin is 0. Tradexa does not store that derived number as free margin, because the API has no `getFreeMargin()`.

## Instrument leverage

After a tick, EURUSD was tradable. The trade-amount fields were unchanged from Stage 1.5: minimum 1000 contracts, increment 1, amount per contract 1, pip price 0.0001, pip scale 4, tick scale 5. Primary EUR, secondary USD.

`getLeverageUse()` returned 100. The public method has no unit text in API 2.13.99. The private field is named `marginUse`. The number matches the account leverage, and that is not enough to treat it as the divisor for required margin.

## Required margin

The New Order manual says required margin, including the weekend figure, is calculated from the selected amount and the leverage of the selected instrument. It does not publish the equation. No `IAccount`, `Instrument`, `IFinancialInstrument`, or `JFUtils` method in this API returns that figure. Calling one was not possible without inventing a method name.

Searched API 2.13.99 sources: there is no `getRequiredMargin`, `getFreeMargin`, or margin-calculation method.

| Size | API amount | Base exposure | Quote notional | Normal margin | Weekend margin | Classification |
| --- | --- | --- | --- | --- | --- | --- |
| 0.01 lot | 0.001 | 1,000 EUR | Unknown in this read | Unknown | Unknown | Unknown |
| 0.1 lot | 0.01 | 10,000 EUR | Unknown in this read | Unknown | Unknown | Unknown |
| 1.0 lot | 0.1 | 100,000 EUR | Unknown in this read | Unknown | Unknown | Unknown |

Base exposure is the documented amount conversion. It does not need a price. Quote notional needs a fresh EURUSD price, and this read did not keep one. Weekend leverage is an account field, broker-verified as 50, and is not the usual 30. It still does not produce a weekend margin number, because the equation is unpublished and instrument leverage has no documented unit. Account leverage 100 was not used as a substitute.

## CHF conversion

`JFUtils.getRate(USD, CHF)` is CHF per 1 USD. The no-side overload uses the median of bid and ask. The ask overload is the adverse side for turning a USD loss into CHF, because a higher USDCHF rate makes the same USD loss worth more CHF. The bid overload is the favorable side. None of these calls invert the pair.

This session returned:

| Source | Value | Check |
| --- | --- | --- |
| USDCHF tick bid | 0.84109 | Broker tick |
| USDCHF tick ask | 0.84116 | Broker tick |
| Tick time | 2026-11-20T10:16:01.027Z | Broker timestamp |
| `getRate` bid | 0.84109 | Matches the tick bid |
| `getRate` ask | 0.84116 | Matches the tick ask |
| `getRate` median | 0.841125 | Equals `(bid + ask) / 2` |
| `convertPipToCurrency` | 0.0000841125 CHF | Equals `0.0001 × 0.841125` |

The pip-cost method again returned the price of one pip on one base unit, not on one standard lot. Per standard lot at the median that is `0.0000841125 × 100000 = 8.41125` CHF. At the ask it is `0.0001 × 0.84116 × 100000 = 8.4116` CHF. The difference is 0.00035 CHF per pip per lot. On the minimum 1,000 units that is 0.0000036 CHF per pip. It is small against a 10,000 CHF equity, and it is still the wrong side for an authorization.

`getRate` does not return a timestamp. The USDCHF tick does. This audit did not store the local receipt clock, so the 15-second age was not measured as a number. A future gate must reject a rate with no timestamp, a future timestamp, or an age above 15 seconds. A missing, zero, negative, `NaN`, or infinite rate is rejected. A CHF-to-USD rate is the wrong direction and is rejected. A median or bid rate is rejected for risk authorization because it is not the adverse ask.

The double-precision error on `8.41125` CHF per lot is below 0.000000001 CHF. That is not a material risk difference.

## Phase 4

`calculateRisk` was not modified. For EURUSD it computes:

- risk amount = equity × risk percent / 100, in the account currency
- pip value per lot = 100,000 × 0.0001 × CHF per 1 USD = 10 × the USD-to-CHF rate
- lots = risk amount / (stop pips × pip value per lot)

That matches an independent calculation when the supplied rate really is CHF per 1 USD. A missing or non-positive rate fail-closes. The 2% risk cap and the 2-lot cap still reject oversized results. Missing equity is `invalid_balance`, not zero.

Phase 4 does not know the broker minimum, the adverse side, quote freshness, or required margin. With a fixture rate of 1 CHF per 1 USD, a 1,000-pip stop and 1% of 10,000 CHF produces 0.01 lot; a 100-pip stop produces 0.1 lot; a 10-pip stop produces 1.0 lot. Those fixture rates are not the live market. The live ask, 0.84116, is the rate a future gate would have to pass in, and only while its timestamp is fresh.

No formula defect was found. The safe addition is a separate gate, not a change to `calculateRisk`.

## Demo gate

`evaluateDemoRiskGate` is a pure check. It is not called by the decision engine, the dashboard, or the adapter's order path. The adapter still has no order path. The gate returns `orderAuthorized: false` and required margin `unknown`.

It rejects unless all of these are present: account type `DEMO`, non-global, connected, state `OK` or `OK_NO_MARGIN_CALL`, currency CHF, fresh positive equity, used margin, known exposure, a fresh EURUSD bid/ask, a fresh USD-to-CHF ask, a positive stop, a risk percent inside the cap, and an amount on the instrument minimum and increment. Even then it stays closed, because required margin is unknown.

## Tests

These mocked checks do not log in. After the live read:

- `npm test`: 35 files, 327 tests passed
- `npx tsc --noEmit` and `npm run build`: passed
- Java `StageOneTest`: 9 tests, 0 failures
- Historical downloader `mvn -DskipTests compile`: passed
- `git diff --check`: passed

The new mocked checks are in `tests/jforex-margin.test.ts`. Java `StageOneTest` still covers the read-only protocol and the integer lot conversion.

## Stage 2

Not ready. CHF pip math can be checked when a fresh ask is supplied. The margin required for the minimum order cannot be verified or safely bounded from API 2.13.99. No order is authorized.
