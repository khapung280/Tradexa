# Phase 10 Stage 1.10 — readiness audit

No order was submitted. The first manual DEMO order is not ready.

## Policy

`DEMO_RISK_POLICY` is safety factor 2.0, utilization ceiling 25%, scope `DEMO_PLANNING_AND_TESTING_ONLY`, approved on 2026-11-20, and `liveTrading: false`.

`validateDemoPreflight` fills a missing factor or limit from that record only. A supplied pair that is not 2.0 and 25% is `MARGIN_POLICY_NOT_APPROVED`. There is no second default. `policyApproved: true` does not set `orderAuthorized`.

`calculateDemoPositionPlan` does not load this policy. With the factor or limit missing, that function stays `MARGIN_POLICY_FAIL` and `orderAuthorized: false`. A different factor or limit cannot report `MARGIN_POLICY_PASS`. It is not called by the decision engine or the dashboard. `evaluateDemoRiskGate` always returns not authorized. Phase 9 still ends at shadow `WAIT`. The adapter rejects `submitOrder`.

## Amounts

The documented EURUSD grid is 1,000 units = API `0.001`, 10,000 units = `0.01`, and 100,000 units = `0.1`. Fractional units, amounts below 1,000, and non-numeric text are rejected. `getTradeAmountIncrement()` remains unit `UNKNOWN` and is not used to approve a size.

## Fresh broker preview

A later manual order needs a new New Order preview for the exact amount. The stored CHF 9/18, 92/185, and 923/1,846 figures are reference observations. They are not fresh confirmation.

The preview record has to include DEMO account type, EURUSD units, CHF, required margin, weekend required margin, preview time, EURUSD bid/ask and time, USDCHF bid/ask and time, and policy version `2026-11-20`. The preview and both quotes must be inside the existing 15-second freshness window. Displayed margin is broker UI. Tradexa's figure stays an estimate.

## First 0.01-lot order

`assessFirstDemoOrderReadiness` checks the demo account, fresh CHF equity, EURUSD and adverse USDCHF quotes, stop distance, spread, slippage, commission, the 1,000-unit amount, the approved policy, a fresh preview, no filled or pending orders, the halt being off, and a one-time manual authorization for 1,000 units.

The execution controls are not built: durable intent, duplicate prevention, broker acknowledgement, fill verification, timeout reconciliation, restart recovery, actual fill price, broker-side stop and target, and position reconciliation. Those gaps stay in the failed-gate list, so the result is `NOT_READY` even when the calculation and a fresh preview are present. `orderAuthorized` and `executionAvailable` stay false.

`npm test` passed 39 files and 377 tests. `npx tsc --noEmit` and `npm run build` passed. Adapter `StageOneTest` passed 9 tests. The downloader was compiled without running its tests.

## Stage 2

Not ready. A fresh preview and the execution controls above are still required before a separately authorized manual DEMO order.
