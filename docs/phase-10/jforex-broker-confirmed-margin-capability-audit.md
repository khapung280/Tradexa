# JForex broker-confirmed margin capability audit

Audit time: 2026-11-20T15:57Z.

Executive verdict: **PARTIAL**.

The installed strategy API documents current account used margin. It does not document free margin, and it does not document required margin for a proposed instrument and size. `brokerConfirmedRequiredMargin` remains **UNAVAILABLE**. Tradexa estimates stay estimated. Stage 2B remains **NOT READY**.

No broker session was started. No method was invoked.

## Installed versions

| Component | Evidence |
|---|---|
| JForex API | `com.dukascopy.api:JForex-API:2.13.99`, Maven POM version `2.13.99` |
| API jar | `C:\Users\Admin\.m2\repository\com\dukascopy\api\JForex-API\2.13.99\JForex-API-2.13.99.jar` |
| API sources | `JForex-API-2.13.99-sources.jar`, inspected locally |
| JForex client | `com.dukascopy.dds2:DDS2-jClient-JForex:3.6.51` |
| SDK bundle | `E:\Jforex SDK\target\JForex-3-SDK-3.6.51.jar`, 92 entries, plugin and tester classes, no `IAccount` and no margin class |
| Java used for `javap` | `C:\Program Files\Java\jdk-21` |
| Tradexa adapter pin | `services/dukascopy-demo-adapter/pom.xml` versions `2.13.99` and `3.6.51` |

`javap -public` on `com.dukascopy.api.IAccount` matches the source interface. The client jar class list has no type whose name contains `Margin`.

## Methods inspected

`IAccount` public methods from the 2.13.99 source and `javap`:

- `getCurrency()`, `getAccountCurrency()`
- `getEquity()`, `getBaseEquity()`, `getBalance()`
- `getLeverage()`, `getUseOfLeverage()`, `getCreditLine()`
- `getMarginCutLevel()`, `getOverWeekEndLeverage()`
- `getUsedMargin()`
- `isGlobal()`, `getAccountId()`, `getAccountState()`, `isConnected()`, `getStopLossLevel()`, `getUserName()`, client accessors

`IContext.getAccount()` returns the last known account state and says that state is updated once in 5 seconds.

`IEngine` was searched for margin, preview, and calculation methods. The only order-related methods are `submitOrder` overloads. They submit an order. They were not called. None returns a margin figure.

`IOrder` has amount and state methods. It has no margin method.

`IHistory` has no margin method.

`IFinancialInstrument.getLeverageUse()` and `Instrument.getLeverageUse()` exist. The interface method has no javadoc. The class returns a private field named `marginUse`, also without a unit comment.

`IMessage` says a server can reject a fill because there is not enough margin. That message follows an order attempt. It is not a preview.

`ITesterClient.setLeverage`, `setWeekendLeverage`, and `setMarginCutLevel` configure a historical tester. They do not calculate required margin.

## Capability comparison

| Capability | Exact API method | Documented semantics | Required inputs | Units/currency | Read-only? | Conclusion |
|---|---|---|---|---|---|---|
| A. Account equity | `IAccount.getEquity(): double` | Current equity. The comment says it can be wrong just after order changes and is updated about every 5 seconds | Connected account through `IContext.getAccount()` | Currency is not stated on this method. Account currency is a separate call | Yes, getter only | Account information. Not proposed-order margin |
| A. Base equity | `IAccount.getBaseEquity(): double` | Equity without open profit/loss. Same 5-second warning | Connected account | Not stated on this method | Yes | Account information |
| B. Used margin | `IAccount.getUsedMargin(): double` | "Returns used margin in account currency" | Connected account | Account currency, as documented | Yes | Current used margin of the existing account. Not margin for a new size |
| C. Free margin | None | No `getFreeMargin`, available-margin, or free-margin method in the API sources | — | — | — | **Not exposed.** Equity minus used margin is not an API field and is not documented as free margin |
| D. Required margin for a proposed order | None | No calculation or preview method on `IAccount`, `IEngine`, `IOrder`, `IContext`, or `IHistory` | — | — | — | **UNAVAILABLE.** `submitOrder` would place an order and was not treated as a margin query |
| E. Account leverage | `IAccount.getLeverage(): double` | Fixed contract value, usually 100 | Connected account | A leverage ratio, not a margin amount | Yes | Not required margin |
| E. Weekend leverage | `IAccount.getOverWeekEndLeverage(): int` | Fixed contract value, comment says usually 30 | Connected account | A leverage ratio | Yes | Not required margin |
| E. Instrument leverage use | `IFinancialInstrument.getLeverageUse(): double` | No javadoc. Implementation returns `marginUse` | Instrument object | **UNVERIFIED** | Yes | Not a documented margin amount for a position size |
| F. Credit line | `IAccount.getCreditLine(): double` | "Returns current available credit" | Connected account | Not stated as margin | Yes | Credit, not free margin and not required margin |
| G. Use of leverage | `IAccount.getUseOfLeverage(): double` | "Returns current use of leverage." Same 5-second warning. Return text says "leverage" | Connected account | **UNVERIFIED.** The javadoc does not define a percent or a currency | Yes | Not required margin |
| G. Margin-cut level | `IAccount.getMarginCutLevel(): int` | Maximum use of leverage before a margin cut | Connected account | A leverage threshold | Yes | Not required margin |

## Free margin versus required margin

Used margin is the margin already consumed by the account, in the account currency. Free margin would be unused buying power. The API does not name or return that value.

Required margin for a proposed order is the broker's charge for a specific instrument and size before that order exists. No installed interface accepts an instrument and an amount and returns that charge. Account leverage and weekend leverage are contract ratios. They do not become a currency amount without a formula that the API does not supply.

`IContext.getAccount()` also warns that the snapshot can be inaccurate after a significant price change. Even the documented used-margin figure is a delayed account snapshot, not a pre-trade calculation.

## Tradexa's current margin code

No production file was changed.

- `estimateEurusdMargin` labels both results `ESTIMATED_NORMAL_MARGIN` and `ESTIMATED_WEEKEND_MARGIN`, with `brokerVerified: false`.
- `evaluateMarginPolicy` adds `marginSafetyFactor` times the selected estimate to used margin once. The weekend scenario uses the weekend estimate, not the normal estimate.
- `applyDemoRiskPolicy` multiplies by the approved `2.0` once and returns `brokerVerified: false`.
- The approved limits remain `marginSafetyFactor` `2.0`, maximum projected utilization `25`, maximum risk `2`, and maximum size `2` lots.
- `assessRequiredMargin` always returns `classification: "unknown"` and null amounts. The terminal reason is `no_required_margin_method`.
- `signalReadiness` rejects a result that claims broker-confirmed margin.
- `positionPlan`, preflight, and guarded authorization keep `brokerVerifiedMargin: false`.
- A search of `src/jforex` found no assignment of broker-verified margin to true.

`documentedUseOfLeveragePercent` is a separate Tradexa calculation, `(used margin / equity) * 100`. It is not the return value of `getUseOfLeverage()`, and it is not required margin.

## Conclusion

**PARTIAL.** A read-only account used-margin getter exists and its javadoc states the account currency. Proposed-order required margin does not. Free margin does not. Credit line, leverage, leverage use, and Tradexa's estimate are not substitutes.

Do not implement a broker-margin call from this audit. There is no documented method to activate. The next planning step remains a fresh closed-candle signal and a timestamped manual preview if a broker figure is required. The API cannot supply that figure by itself.

## Checks

No source change was made, so the adapter was not rebuilt.

- `tsc --noEmit`: passed.
- `tests/jforex-margin.test.ts`, `tests/jforex-preflight.test.ts`, and `tests/jforex-runtime-safety-harness.test.ts`: 3 files, 29 tests, passed.
- `npm run build`: passed.
- Protected hashes unchanged: M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`, M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`, native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`, `ready=YES`.

`ready=YES` is the historical dataset marker, not broker readiness.

## Safety

No broker session was started. No order was submitted. `JForexArmedSubmit` was not constructed. No authorization id or position was created. The execution flags were not changed. The emergency halt was not changed. `.env` was not read or modified. Nothing was committed or pushed.
