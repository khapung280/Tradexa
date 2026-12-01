# Demo risk policy

Approved on 2026-11-20. Scope: DEMO planning and testing only. This is not a live-trading policy, and it does not authorize an order.

| Setting | Value |
| --- | --- |
| Margin safety factor | 2.0 |
| Maximum projected margin utilization | 25% |
| `policyApproved` | true |
| `policyScope` | `DEMO_PLANNING_AND_TESTING_ONLY` |
| Live trading | false |

The definition is `DEMO_RISK_POLICY` in `src/jforex/demoRiskPolicy.ts`. `validateDemoPreflight` uses it when the caller does not pass the two numbers. A different pair stays `MARGIN_POLICY_NOT_APPROVED`.

Projected used margin is current used margin plus `2 × estimated margin`. Projected utilization is that sum divided by fresh positive CHF equity, in percent. Utilization above 25% fails. Missing or non-positive equity fails closed. An unknown holding horizon uses the weekend estimate. The credit line is not an input. The margin figure remains an estimate. `brokerVerified` stays false.

These user-supplied weekend preview figures show the arithmetic. They are not stored as broker rules.

| Size | Weekend margin | Buffered margin | Utilization on CHF 10,000 | Result |
| --- | ---: | ---: | ---: | --- |
| 0.01 lot | CHF 18 | CHF 36 | 0.36% | Passes the 25% calculation |
| 0.10 lot | CHF 185 | CHF 370 | 3.70% | Passes the 25% calculation |
| 1.00 lot | CHF 1,846 | CHF 3,692 | 36.92% | Fails the 25% calculation |

Used margin is added before the percentage. The 2% risk cap, the 2-lot cap, and the documented one-EUR amount grid are unchanged. `getTradeAmountIncrement()` still has no documented unit.

A preflight that passes this policy still returns `orderAuthorized: false`, `executionAvailable: false`, and `status: NOT_AUTHORIZED`. The policy is not connected to an order method. The older position-plan function does not load this policy by itself, so a missing factor there remains a closed gate.

`npm test` passed 38 files and 374 tests. `npx tsc --noEmit` and `npm run build` passed. Adapter `StageOneTest` passed 9 tests. The downloader was compiled without running its tests. Protected hashes are unchanged and `READY` is `ready=YES`.

Further read-only verification is still required before any execution stage. The estimate has not been confirmed as the broker's required margin, and the amount-increment getter unit is still unknown.
