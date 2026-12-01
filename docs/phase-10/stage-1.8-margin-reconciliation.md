# Phase 10 Stage 1.8 — margin reconciliation and amount units

This was a read-only check. No order was submitted. The position plan still returns `orderAuthorized: false`, and `SIZE_INCREMENT_UNKNOWN` remains unless a caller explicitly says the increment unit has been verified. The margin estimate remains `brokerVerified: false`.

Labels used below:

- **Documented API:** text in the installed JForex API 2.13.99 sources and the public javadoc.
- **Documented wiki:** the Dukascopy strategy or desktop manual pages checked for this stage.
- **Broker read:** one DEMO connection on 2026-11-20. Account and quote fields came from that connection.
- **User-supplied UI:** the earlier New Order figures supplied for Stage 1.7. Their preview time was not recorded.
- **Estimate:** Tradexa arithmetic. It is not the New Order panel.
- **Unknown:** the API text does not define the unit.

The desktop was not inspected. The screen-control helper did not start, and no New Order control was clicked.

## Amount units

`IEngine.submitOrder` documents its amount parameter as "amount in millions". The strategy wiki says the same thing and gives the EURUSD scale: amount `1` buys 1,000,000 EUR, and the minimum order is 1,000 EUR, submitted as `0.001`. XAU/USD and XAG/USD are documented exceptions and are outside this check.

The same wiki page says the order-amount increment is one unit. Its examples submit 1,234 units as `0.001234` and 1,001 units as `0.001001`. It also says `0.00123456789` becomes an order of 1,235 units. That is platform rounding described by the wiki. Tradexa does not copy it: a fractional unit is rejected rather than rewritten.

`getMinTradeAmount()` is documented as contracts. The SDK default and this DEMO read both returned 1,000. That number matches the wiki's 1,000-unit minimum. The API does not contain a sentence that says one EURUSD contract is one euro.

`getTradeAmountIncrement()`, `getAmountPerContract()`, and `getMaxTradeAmount()` have no unit text in API 2.13.99. The source comment on amount per contract says it is the underlying asset per contract for CFD instruments. This DEMO read returned increment 1, amount per contract 1, and maximum 500,000,000. Those numbers are broker reads. Their units stay **unknown**. The value 1 does not by itself prove the getter is one euro, one lot, or one million. `SIZE_INCREMENT_UNKNOWN` stays in the position plan.

No API method was found that validates a hypothetical amount without `submitOrder`. The wiki examples are documentation, not an acceptance from this account. The desktop manual says the amount tooltip shows Units, Amount step, Min Amount, and Max Amount. That tooltip was not read in this session.

The conversion that is documented is:

| Quantity | EURUSD value | Evidence |
| --- | --- | --- |
| 1 standard lot | 100,000 EUR | Phase 4 lot size, equal to API amount 0.1 |
| API amount 1 | 1,000,000 EUR | Javadoc and strategy wiki |
| API amount 0.001 | 1,000 EUR | Strategy wiki minimum |
| API amount 0.001001 | 1,001 EUR | Strategy wiki example |
| API amount 0.001234 | 1,234 EUR | Strategy wiki example |

Integer sizes of 1,000, 1,001, 1,002, 1,010, 1,100, and 10,000 units sit on that documented one-unit grid. This stage does not claim the broker accepted them on the DEMO account.

## Read-only snapshot

One DEMO connection. It connected, returned the fields below, and stopped. Filled orders were 0 and pending orders were 0. `orderAuthorized` was false.

| Field | Value | Label |
| --- | --- | --- |
| Account type | DEMO | Broker read |
| `isGlobal()` | false | Broker read |
| State | OK | Broker read |
| Currency | CHF | Broker read |
| Equity | 10,000, fresh | Broker read at 2026-11-20T10:53:45.231Z |
| Used margin | 0 | Broker read |
| Account leverage | 100 | Broker read on this connection, not a stored rule |
| Weekend leverage | 50 | Broker read on this connection, not a stored rule |
| EURUSD bid / ask | 1.09633 / 1.09636 | Broker tick at 2026-11-20T10:53:44.889Z |
| EURUSD receipt | 2026-11-20T10:53:46.709Z | Local receipt, age 1,820 ms |
| USDCHF bid / ask | 0.84170 / 0.84179 | Broker tick at 2026-11-20T10:53:44.894Z |
| USDCHF receipt | 2026-11-20T10:53:46.780Z | Local receipt of the instrument message |
| Minimum amount | 1,000 | Broker read. Javadoc unit: contracts |
| Increment | 1 | Broker read. Getter unit: unknown |
| Amount per contract | 1 | Broker read. Getter unit: unknown |
| Maximum amount | 500,000,000 | Broker read. Getter unit: unknown |
| `getLeverageUse()` | 100 | Broker read. Unit still undocumented |
| Required margin | unavailable | No API method |

The EURUSD and USDCHF broker timestamps are 5 ms apart. Both receipts are inside the 15-second freshness limit. This is a synchronized quote pair for the estimate. It is not a New Order preview.

## Estimate at that quote

The candidate remains:

`base units × EURUSD ask × USDCHF ask / leverage`

USDCHF ask is the adverse CHF side. The account leverage inputs were 100 and 50 from this same connection. The result is an estimate.

| EUR units | Estimated normal CHF | Estimated weekend CHF | Nearest franc |
| ---: | ---: | ---: | --- |
| 1,000 | 9.229048844 | 18.458097688 | 9 and 18 |
| 10,000 | 92.29048844 | 184.58097688 | 92 and 185 |
| 100,000 | 922.9048844 | 1,845.8097688 | 923 and 1,846 |

## User-supplied preview, different time

| EUR units | Displayed normal CHF | Displayed weekend CHF |
| ---: | ---: | ---: |
| 1,000 | 9 | 18 |
| 10,000 | 92 | 185 |
| 100,000 | 923 | 1,845 |

Five of the six nearest-franc estimates match those displayed francs. The 100,000-unit weekend estimate rounds to 1,846, while the earlier display was 1,845. The unrounded estimate is about 0.81 CHF above that display. The preview has no timestamp, so this is not broker parity and the formula was not adjusted to close the gap. `brokerVerified` stays false.

The JForex New Order manual says regular and weekend margin depend on the amount and the instrument leverage. It does not publish the equation. A Dukascopy Europe calculator page shows `(trade size × market price) / leverage` and its example is in dollars. It does not document the CHF conversion used here.

## Weekend leverage

This account read returned weekend leverage 50 and normal leverage 100. The same numbers were read earlier, and Dukascopy's March 2024 notice replaced the old usual weekend leverage of 30 with 50. The Swiss margin page says weekend conditions normally begin about 18:00 GMT on Friday, several hours before the close, and last until the market opens. This snapshot was at 10:53 UTC, so the account was still on the weekday leverage field. The weekend margin column can be displayed before that time. The desktop column was not read, so the account field and the panel were not compared.

## Margin policy, not approved

The safety factor multiplies the estimate before it is added to used margin. It exists because the estimate can differ from the panel and because weekend margin is larger. The utilization limit is the maximum share of equity that projected used margin may reach. Neither value is an account setting and neither was approved.

Candidate offered for review only: safety factor 2, maximum utilization 25%. `approved` is false. The plan does not load this candidate. With used margin 0 and equity 10,000, applying it to the weekend estimate from the snapshot above gives:

| EUR units | Projected weekend utilization | Candidate result |
| ---: | ---: | --- |
| 1,000 | 0.369% | Would pass this candidate |
| 10,000 | 3.692% | Would pass this candidate |
| 100,000 | 36.916% | Would fail this candidate |

Without an explicit factor and limit, the gate remains `MARGIN_POLICY_FAIL`. Passing the candidate into a calculation still does not authorize an order.

## What the user can read on the desktop

1. Use the DEMO session already open. Do not switch to a live account.
2. Open New Order for EURUSD. Do not click the bid price, the ask price, Buy, Sell, or Submit.
3. Enter 1,000 units, or 0.001 if the amount field is in millions. Do not submit.
4. Hover the amount field or read the calculator. Record Units, Amount step, Leverage, Weekend Leverage, Required Margin, Required Margin on w/e, and whether the amount is labeled CHF.
5. Repeat for 10,000 and 100,000 units.
6. At the same moment, record EURUSD and USDCHF bid and ask and the clock time.
7. A screenshot of the tooltip and the two quotes is enough. Leave the account number out of it.

## Validation

- `npm test`: 37 files, 361 tests passed.
- `npx tsc --noEmit` and `npm run build`: passed.
- Adapter `StageOneTest`: 9 tests, 0 failures.
- Downloader `mvn -DskipTests compile`: passed. Its tests were not run.
- Protected hashes unchanged. `READY` is `ready=YES`. `.env` was not modified.
- Nothing was committed.

## Tests

`tests/jforex-stage18.test.ts` covers the documented millions scale, the six hypothetical unit counts, rejection of a fractional unit, the minimum, the getter remaining unknown, a price change, normal versus weekend leverage, a stale quote, missing leverage, missing equity, a preview without a timestamp, and the unapproved policy candidate. The recorded prices appear only in that test and in this note. They are not constants in the estimate function.

## Stage 2 blockers

- The New Order panel was not read at the same time as the quote, so the estimate is not broker-confirmed.
- `getTradeAmountIncrement()` still has no documented unit, so the final amount gate stays closed.
- The margin-safety factor and utilization limit are not approved.
- No order path was added.
