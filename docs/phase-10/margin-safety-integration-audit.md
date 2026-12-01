# Margin safety integration audit

Audit time: 2026-11-20T16:06Z.

Executive verdict: **PARTIAL**.

Estimated margin stays estimated on every production function that was traced. `brokerConfirmedRequiredMargin` remains **UNAVAILABLE**. Stage 2B remains **NOT READY**. The broker-confirmed margin gate has no API source, and `evaluateSignalReadiness` still trusts a caller-built preview assessment when that assessment says it is usable and lists no blockers.

## Repository state

No commit, push, merge, or deployment. `.env` was not modified. The pre-existing dirty dashboard and risk files were left as they were.

Changed for this audit:

- `src/jforex/firstOrderReadiness.ts`
- `src/jforex/execution/authorization.ts`
- `src/jforex/manualPreviewCapture.ts`
- `src/jforex/marginEstimate.ts`
- `src/jforex/demoRiskPolicy.ts`
- `src/jforex/signalReadiness.ts`
- `tests/jforex-margin-safety.test.ts`

## Call path

```text
Local formula (estimateEurusdMargin)
  classification estimated, brokerVerified false
  -> evaluateMarginPolicy or applyDemoRiskPolicy
     used margin + 2.0 × one selected estimate
  -> validateDemoPreflight
     marginSource ESTIMATED_NORMAL_MARGIN or ESTIMATED_WEEKEND_MARGIN
     brokerVerifiedMargin false, orderAuthorized false
  -> calculateDemoPositionPlan
     warning margin_is_estimated_not_broker_confirmed
  -> assessManualPreview / assessBoundAuthorization / assessFirstDemoOrderReadiness
     ESTIMATED_MARGIN and BROKER_API_CONFIRMED are rejected
  -> evaluateSignalReadiness
     a broker-confirmed claim is rejected
     review does not authorize
  -> evaluateDemoRiskGate
     requiredMargin unknown, ok false
  -> dashboard GET /api/demo-planning
     estimated fields unavailable, orders disabled
  -> POST /api/order
     403, no order sent
```

Account `getUsedMargin` enters only as current used margin. `assessRequiredMargin` never turns it into a proposed-order figure. Credit line stays `available_credit` in `demoClient`. Leverage is a divisor in the local formula, not a margin amount.

Provenance can be dropped in one place: `evaluateSignalReadiness` accepts a `PreviewEvidence` object. If that object says `usableForCurrentPreflight: true`, `brokerApiConfirmed: false`, and `blockers` is empty, the function does not re-read the preview source. A hand-built object can therefore reach `READINESS_REVIEW_REQUIRED`. The result type has no broker-confirmed margin field, and the execution flags on that result are literal false.

## Provenance rules

| Margin type | Production classification |
|---|---|
| Local calculation | `estimated`, labels `ESTIMATED_NORMAL_MARGIN` and `ESTIMATED_WEEKEND_MARGIN`, `brokerVerified: false` |
| Account used margin | A currency amount already consumed. It is not proposed-order required margin |
| Credit line | `available_credit` |
| Leverage and leverage use | Ratios or an undocumented instrument field. Not a margin amount |
| Proposed-order required margin | `unknown` / `UNAVAILABLE` from `assessRequiredMargin` |

`brokerVerified: true` is not assigned by any production return. Copying that flag onto an estimate does not change `assessRequiredMargin` or `assessManualPreview`, which always returns `brokerApiConfirmed: false`.

## Used margin versus required margin

`IAccount.getUsedMargin()` describes margin the account has already consumed. Tradexa adds the safety buffer to that number when it projects utilization. The projection is labeled a Tradexa estimate.

Required margin for a proposed EURUSD size still comes only from `assessRequiredMargin`, which returns `classification: "unknown"` and null amounts, including when the account is fresh and the leverage unit is marked known. The terminal reason is `no_required_margin_method`.

## Adversarial results

All 23 cases are in `tests/jforex-margin-safety.test.ts`. The file passed.

| Case | Result |
|---|---|
| 1. Normal estimate cannot pass as broker-confirmed | Pass. Label stays `ESTIMATED_NORMAL_MARGIN`; required margin stays unknown |
| 2. Weekend estimate cannot pass as broker-confirmed | Pass. Weekend label stays estimated |
| 3. `brokerVerified: true` on an estimate is rejected | Pass. Preview is unusable and the signal path blocks |
| 4. Copied metadata cannot upgrade an estimate | Pass. An exact franc match stays `numeric_only` and `brokerVerified: false` |
| 5. Used margin cannot replace required margin | Pass. A CHF 250 used-margin input still leaves required margin unknown |
| 6. Credit line cannot replace free margin | Pass. Adapter source keeps credit separate and has no free-margin field |
| 7. Leverage cannot replace a margin amount | Pass. The estimate is notional divided by leverage, and required margin stays null |
| 8. Missing provenance is rejected | Pass |
| 9. Unknown provenance is rejected | Pass |
| 10. Stale account snapshot cannot satisfy fresh margin | Pass. Reason `stale_account` or `stale_equity` |
| 11. Wrong account or session is rejected | Pass |
| 12. Wrong instrument or size is rejected | Pass |
| 13. Currency mismatch is rejected | Pass |
| 14. Zero, negative, NaN, and Infinity are rejected | Pass. This was a defect and is now closed |
| 15. Safety factor is applied once | Pass. CHF 100 becomes CHF 200, not CHF 400. The preflight stores CHF 9.9 and projects 0.198% |
| 16. Weekend and normal scenarios stay separate | Pass. The same inputs pass the normal scenario and fail the weekend scenario |
| 17. Utilization above 25% is rejected | Pass |
| 18. Risk above 2% is rejected | Pass |
| 19. Size above 2 lots is rejected | Pass |
| 20. Missing mandatory margin does not reach review | Pass for a null, NaN, or infinite utilization and for a broker-confirmed claim |
| 21. Dashboard cannot forge broker confirmation | Pass. POST planning is 405 and POST `/api/order` is 403 |
| 22. Forged or stale preview cannot bypass the listed blockers | Pass after the signal-path fix |
| 23. Failure paths leave execution flags false | Pass |

Case 20 does not mean a review state is unreachable. A finite utilization at or below 25%, with the broker-confirmed claim false, can still reach `READINESS_REVIEW_REQUIRED`. That state does not authorize an order.

Case 22 now rejects a preview assessment that claims to be usable while still carrying blockers. An assessment that claims to be usable and carries no blockers is still trusted. That remaining trust is why the verdict stays PARTIAL.

## Policy

The approved limits are unchanged: safety factor 2.0, projected utilization 25%, risk 2%, size 2 lots, scope `DEMO_PLANNING_AND_TESTING_ONLY`, `liveTrading: false`.

`evaluateMarginPolicy` adds `used margin + factor × the selected estimate`. `applyDemoRiskPolicy` multiplies the supplied estimate by 2.0 once. The preflight stores the unbuffered estimate and reports `appliedSafetyFactor: 2`. An unknown horizon does not average the two scenarios. `requiredMarginScenario` returns null when the horizon and weekend permission disagree.

## Dashboard and API

The page copy says the margin figures are estimated and the recorded panel is not broker-confirmed. It includes `DEMO PLANNING ONLY`, `NO ORDER SUBMISSION`, and `LIVE TRADING UNAVAILABLE`. It does not call `submitOrder` or `/api/order`. The planning response does not include `accountIdFingerprint`, and `accountIdentityDisplayed` is false.

The handler test and the already-running dashboard both returned orders disabled, execution flags false, estimated margin `unavailable`, user-reported classification, and halt `fail_closed`. The running process was not restarted. It was started before this patch, so the live process does not prove the new source checks. Those checks were verified by calling the updated functions.

## Evidence classes

| Class | Evidence |
|---|---|
| A. Unit tests | 49 files, 445 tests, including the 23 margin-safety cases |
| B. Production-function integration | The cases call `estimateEurusdMargin`, `evaluateMarginPolicy`, `validateDemoPreflight`, `assessManualPreview`, `assessBoundAuthorization`, `assessFirstDemoOrderReadiness`, `evaluateSignalReadiness`, `evaluateDemoRiskGate`, and `handleDashboardRequest` |
| C. Dashboard runtime | One GET of the existing `127.0.0.1:8787` process. It confirms the closed flags on the code that process loaded earlier. It does not load this patch |
| D. Broker | Not performed. No session was started |

`tsc --noEmit` and `npm run build` passed.

## Defects and fixes

1. `assessFirstDemoOrderReadiness` labeled every non-user-reported numeric preview `broker_ui`, including an estimate, an API label, or a missing source. The display is now `broker_ui` only for `TIMESTAMPED_BROKER_UI` with a positive margin. Other sources display `absent`. `brokerVerifiedMargin` remains false.

2. Preview and policy checks accepted zero margin, and the preview checks accepted a negative finite margin. Zero, negative, NaN, and infinite proposed margins now fail. Used margin of zero remains valid because a flat account has no consumed margin.

3. `evaluateSignalReadiness` ignored preview blockers when `usableForCurrentPreflight` was true. Any blocker, or a broker-API-confirmed flag, now keeps the state at `PREFLIGHT_BLOCKED`.

No strategy logic, policy number, or order path was added.

## Remaining blockers

- Proposed-order required margin is still unavailable in JForex API 2.13.99.
- A caller can still build a preview assessment with an empty blocker list and a usable flag. The signal function does not recompute that assessment.
- `READINESS_REVIEW_REQUIRED` is a planning state. It is not an execution authorization, and it is not broker confirmation.
- The running dashboard has not been reloaded with this patch.
- Stage 2B remains NOT READY.

## Next engineering task

Keep broker-confirmed required margin unavailable. Do not connect a session to invent it. The next code task, if one is needed, is to stop `evaluateSignalReadiness` from trusting a hand-built usable flag and to make it consume the same preview assessment object that `assessManualPreview` returns. That change should keep `READINESS_REVIEW_REQUIRED` non-authorizing.

## Safety confirmation

No broker session was started. No order was submitted. No authorization id was created. No position was opened. `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled` stay false on the tested paths. The emergency halt remains `fail_closed`. Estimated margin remains `brokerVerified: false`. `.env` was not changed. The protected hashes match:

- M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`

`ready=YES` is the dataset marker, not broker readiness.
