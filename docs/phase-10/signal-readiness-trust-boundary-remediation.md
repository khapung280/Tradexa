# Signal readiness trust-boundary remediation

Remediation time: 2026-11-20T17:48Z.

Executive verdict: **PASS** for the caller-controlled preview flag. `READINESS_REVIEW_REQUIRED` is now reached only after `assessManualPreview` recomputes the raw capture. Stage 2B remains **NOT READY**. `brokerConfirmedRequiredMargin` remains **UNAVAILABLE**.

## Root cause

`evaluateSignalReadiness` treated `PreviewEvidence` as a finished validation result. The fields `usableForCurrentPreflight: true` and `blockers: []` were caller-controlled. After the quote, book, and planning checks passed, those two fields were enough to return `READINESS_REVIEW_REQUIRED`. The function did not call `assessManualPreview`, so it never saw the instrument, account, amount, quotes, timestamps, source, or preview identity.

The only production caller is `demoPlanningDiagnostics`. It passed `preview: null` and `preflightRequested: false`, so the dashboard path did not use the hole. Tests and any other direct caller could.

## Call path before

```text
Caller-built { usable: true, blockers: [] }
  -> evaluateSignalReadiness
  -> preflight blockers (fingerprint, quote, book, session)
  -> trust the usable flag
  -> planning bounds (risk, lots, utilization, broker-margin claim)
  -> READINESS_REVIEW_REQUIRED
```

Execution flags stayed false. The defect was the review transition, not an order submission.

## Trusted boundary after

The input no longer carries a success flag. It carries `previewCapture` and `previewPlan`.

```text
Raw capture + plan quotes, amount, scenario, and expected identity
  -> assessManualPreview
     instrument EURUSD, account type DEMO, currency CHF, amount unit base_units
     account fingerprint taken from the readiness input, not from the capture
     identity recomputed and compared with the plan
  -> extra claims on the object are rejected
     brokerApiConfirmed true
     a non-empty blockers list
     usable true together with either of those
  -> displayed amount must equal the position size in base units
  -> planning bounds still run
  -> READINESS_REVIEW_REQUIRED only when every recomputed blocker list is empty
```

A missing capture or plan stays `PREVIEW_REQUIRED`. The states are unchanged. There is no `READY_TO_EXECUTE` state. The result still sets every execution flag false, writes no record, and issues no authorization.

`assessManualPreview` still returns `brokerApiConfirmed: false`. A source of `BROKER_API_CONFIRMED` or `ESTIMATED_MARGIN` cannot become usable. A timestamped UI capture can reach review only when its own fields match the plan. That is a planning review, not broker-confirmed required margin and not an order authorization.

The signal id is still the hash of the candle closes, strategy id, and strategy version. A caller-supplied string is not accepted as that id.

## Files

- `src/jforex/signalReadiness.ts`: removed `PreviewEvidence` and recompute the preview inside the evaluator.
- `src/jforex/execution/diagnostics.ts`: the only production caller now passes a null capture and a null plan.
- `tests/jforex-readiness-fixture.ts`: raw evidence builder for tests.
- `tests/jforex-readiness-trust-boundary.test.ts`: the adversarial cases below.
- Existing readiness, harness, adversarial, and margin-safety tests now supply raw evidence instead of a usable flag.

No Telegram command and no dashboard route constructs a preview capture. `POST /api/demo-planning` stays 405. `POST /api/order` stays 403.

## Adversarial results

All of these ran through `evaluateSignalReadiness` and passed.

| Case | Result |
|---|---|
| 1. `usable: true` and no blockers, without capture fields | Blocked. `source_classification_missing` |
| 2. Fabricated validation identity | Blocked. `preview_identity_mismatch` |
| 3. Forged candle provenance | Standby. `wrong_provenance` |
| 4. `brokerApiConfirmed: true` on an otherwise matching capture | Blocked. `manual_preview_not_api_confirmed` |
| 5. Future validation timestamp | Blocked. `capture_timestamp_in_future` |
| 6. Forged signal id | The result id is the recomputed candle hash. The forged string is not adopted |
| 7. Wrong account fingerprint or book session | Blocked |
| 8. Wrong instrument | Blocked. `instrument_mismatch` |
| 9. Position size that does not match the preview amount | Blocked. `position_size_mismatch` |
| 10. Missing capture and plan | `PREVIEW_REQUIRED` |
| 11. Missing amount and margin fields | Blocked |
| 12. Unknown verification status | Blocked. `verification_status_not_matched` |
| 13. Stale book or stale preview timestamps | Blocked |
| 14. Future-dated book or preview timestamp | Blocked |
| 15. Price changed under the previous preview identity | Blocked. `preview_identity_mismatch` |
| 16. `usable: true` together with blockers | Blocked. `contradictory_preview_claim` |
| 17. Usable claim with an unresolved blocker | Blocked |
| 18. Expired quote plus a matching capture | Blocked. `expired_quote`. Review reason absent |
| 19. `ESTIMATED_MARGIN`, or a broker-confirmed margin claim | Blocked |
| 20. Account used margin as required margin | `assessRequiredMargin` stays `unknown` / `no_required_margin_method` |
| 21. Invalid cases reach review | None of the invalid fixtures did |
| 22. Matching raw evidence | `READINESS_REVIEW_REQUIRED`, flags false, no authorization |
| 23. Execution flags | All four remain false |
| 24. Authorization id | `authorizationIssued` false. The evaluator does not call `grantPrepared` or `beginIntent` |
| 25. Order submission | The evaluator does not reference `submitOrder` or `JForexArmedSubmit`. Order routes stay closed |
| 26. Emergency halt | `fail_closed` on every result |

These are fixture results. They do not verify a broker.

## State machine

The states remain `STANDBY_NO_VALID_SIGNAL`, `SIGNAL_CANDIDATE`, `PREFLIGHT_BLOCKED`, `PREVIEW_REQUIRED`, and `READINESS_REVIEW_REQUIRED`. Review means the recomputed preview and the planning bounds passed. It does not authorize execution.

## Margin policy

Unchanged. Safety factor 2.0 applied once, utilization cap 25%, risk cap 2%, size cap 2 lots. Estimates stay `brokerVerified: false`. Normal and weekend labels stay estimated. Credit line and leverage are not required-margin inputs to this evaluator. A broker-confirmed margin claim is still rejected.

## Dashboard

The public planning response is built with a null capture, so it cannot enter review through a forged assessment. The handler tests reject `POST /api/demo-planning` and `POST /api/order`. No public route was added.

## Checks

| Check | Result |
|---|---|
| A. Unit and integration tests | 50 files, 467 tests, passed. This includes the trust-boundary file, signal readiness, the runtime harness, margin, and preflight tests |
| B. Production functions | The cases call `evaluateSignalReadiness`, which calls `assessManualPreview` |
| C. Dashboard runtime | **NOT PERFORMED.** Nothing was listening on `127.0.0.1:8787`, so there was no existing Tradexa process to restart. A new listener was not started |
| D. Broker | Not performed |
| `tsc --noEmit` | Passed |
| `npm run build` | Passed |

## Remaining blockers

- Proposed-order required margin is still unavailable.
- A fully consistent timestamped preview can reach review. That transition is non-authorizing.
- The live dashboard was not reloaded because it was not running.
- Stage 2B remains NOT READY.

## Next step

Keep the review state non-authorizing. Do not connect a broker to manufacture required margin. The next planning step is still a fresh closed-candle signal plus a real preview capture whose fields survive `assessManualPreview`.

## Safety confirmation

No broker session was started. No order was submitted. No authorization id was created. No position was opened. The four execution flags remain false. The halt remains `fail_closed`. Estimated margin remains `brokerVerified: false`. `.env` was not modified. The protected hashes match:

- M1 ledger `ea2828be257fe4457755290f955575d39b1924fc2897cabe3c15564c19cad869`
- M1 scheduler `008aacec2aab5da541be387bc68dc7863a7d29552a00991ae33e5e8d86608440`
- Native session `6fb17b300c49a7a184e7655da6a9fa647cfc6e959d1a299152fb9af9316979fb`

`ready=YES` is the dataset marker, not broker readiness. Nothing was committed or pushed.
