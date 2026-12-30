# PHASE 56 — Tradexa Independent End-to-End Verification Audit

Audit window: 2026-12-23, during the open US cash session.  
Scope: independent read-only verification of the US stock pipeline. Previous phase completion was not treated as production readiness.  
This audit did not modify production code or configuration, strategies, thresholds, budget, risk, `.env`, or credentials. No order was submitted, cancelled, or modified. No candidate was fabricated. Forex, OANDA, JForex, and Dukascopy were not touched. Nothing was committed or pushed. No later phase was started.

Confirmed findings and hypotheses are labeled separately.

## 1. Executive summary

Tradexa can scan the 20-symbol US watchlist on live Alpaca IEX daily candles, evaluate the four production strategies, and keep order submission disabled. That scanner path is real. The rest of the trading pipeline has not been shown to work end to end on a genuine market candidate.

No genuine historical or live example has passed Scanner → Entry → Exit → TimeMachine → Budget → Risk → PaperValidation → PaperBroker. The only complete pipeline success on record is the Phase 45 fixture run. That fixture is not live evidence.

Current live state during this audit:

- Scanner: 20/20 scanned, `NO_SETUP_FOUND`, 0 valid setups
- Monitor: `NO_SETUP_FOUND`, 0 candidates
- PaperReadiness: `NO_CANDIDATE`
- Saved integration: failed at scanner, later stages skipped
- PaperBroker submission: disabled

A separate Trader-Entry page check for TSLA did find a real opening-range trigger today. That is not a scanner candidate. The production pipeline does not promote an Entry trigger unless the scanner first reports a bullish setup.

Tradexa is **not ready** for a genuine Alpaca Paper trade.

Overall system classification: **PARTIALLY_VERIFIED**

## 2. Module-by-module evidence matrix

| Module | Classification | Evidence | Test/report reference | Remaining limitation | Next verification needed |
| --- | --- | --- | --- | --- | --- |
| Trader-Scanner | VERIFIED | Live Alpaca IEX daily scan of 20 symbols, completed candles, four real strategy evaluations, receipt-time quote freshness | Phase 36, 54.1–54.3, 55; this audit GET `/api/trader-scanner`; scanner tests | IEX is not SIP. No live setup has appeared in the recent open-session observations. Intermittent genuine `stale_quote` remains | Observe a genuine scanner match if one appears. Do not loosen rules to create one |
| Trader-Entry | PARTIALLY_VERIFIED | Production `evaluateTraderEntry` replayed on real historical IEX 5-minute bars. Live TSLA ORB trigger observed today | Phase 39, 40; this audit GET `/api/trader-entry?symbol=TSLA&write=0`; entry tests | Live pipeline Entry has not run, because the scanner found no setup. Production calendar still differs from the research NYSE calendar on some dates. Default Entry GET writes `trader/entry.json` | After a genuine scanner match, confirm Entry uses that symbol and current-session IEX bars |
| Trader-Exit | PARTIALLY_VERIFIED | Stop, target, rounding, and flat-by rules implemented and fixture/reel tested. This audit computed a live plan from the current TSLA entry | Phase 41; this audit GET `/api/trader-exit`; `tests/trader-exit.test.ts` | Saved `trader/plan.json` is still the 2026-12-18 plan. Live pipeline Exit has not run. ATR live fetch was not re-run in this audit | After a genuine triggered Entry, confirm Exit writes a same-day plan with stop < entry < target |
| Trader-TimeMachine | PARTIALLY_VERIFIED | Phase 42 ran a real Alpaca IEX simulation on the 2026-12-18 TSLA plan. Fixture reel replay matches the reference | Phase 42; this audit GET `/api/trader-timemachine`; `tests/trader-timemachine.test.ts` | Current dashboard GET returned `auth_rejected` and no result. Dashboard TimeMachine uses default market-data credentials. Live pipeline TimeMachine has not run since the paper-credential split | Re-run TimeMachine on a genuine plan with the same credential path the live monitor uses |
| Trader-Budget | PARTIALLY_VERIFIED | Whole-share sizing and configured limits exist. Paper budget config is currently VALID for the approved $10,000 allocation | Phase 43, 51; this audit GET `/api/trader-paperbudget`; budget tests | No live `trader/orders.json` exists. PaperBudget dashboard inspects config and saved state; it does not call `sizeTrade`. Fixture $5,000 examples are not the live budget | After a genuine plan, confirm whole-share size against every live limit and write one proposed order |
| Trader-Risk | PARTIALLY_VERIFIED | Fail-closed behavior is live: missing `trader/orders.json` returns no assessment. Fixture PASS/BLOCK checks exist | Phase 44; this audit GET `/api/trader-risk`; `tests/trader-risk.test.ts` | No live assessment has been generated. `trader/portfolio.json`, `trader/prices.json`, and `trader/state/broker.json` are absent. Integration refuses Risk if those files are missing | Provide or generate the required Risk inputs through the existing production path, then assess one genuine proposed order |
| Trader-PaperValidation | PARTIALLY_VERIFIED | Live paper account GET and MATCHED reconciliation were demonstrated. Live dry-run correctly BLOCKED when the scanner found no setup | Phase 48, 52, 53; saved `trader/papervalidation/state.json`; this audit dashboard and monitor reads | No live `DRY_RUN_PASS` exists. Dashboard PaperValidation shows the overnight saved snapshot. Account `retrieved_at` is stamped from the caller clock | After a genuine Risk PASS, run PaperValidation against a fresh paper snapshot and current local broker state |
| Trader-PaperBroker | PARTIALLY_VERIFIED | Paper-only GETs, ACTIVE paper account, submission disabled. This audit monitor cycle retrieved a fresh paper account | Phase 47, 48, 52; this audit monitor account snapshot and GET `/api/trader-paperbroker` | Dashboard PaperBroker page still shows the 05:55:27Z saved sync. No live order was prepared from a genuine candidate. Submission remains off, as required | Keep submission disabled. After a genuine proposal, verify prepare/reconcile only if separately authorized |

Integration orchestrator, used by PaperValidation and the live monitor: **PARTIALLY_VERIFIED**. Fixture pipeline passed. Live saved run stopped at scanner.

## 3. Actual production pipeline

```text
Dashboard worker
  -> runMarketMonitorCycle
    -> runTraderScanner                  [live Alpaca IEX daily + quotes]
    -> if SETUPS_FOUND and cash session open:
         evaluateCandidates
           -> long-only / duplicate / account / quote / 5m gates
           -> runTraderPaperReadiness
             -> runTraderPaperValidation
               -> fresh paper-account GET
               -> reconcile local PaperBroker state
               -> runTraderIntegration
                    Scanner -> Entry -> Exit -> TimeMachine -> Budget -> Risk
               -> buying-power and bracket dry-run
           -> observation stages and optional 60s proposal
    -> recordObservationFromMonitor

PaperBroker submit path exists in code, but production allowSubmit is false
and TRADER_PAPER_ORDER_SUBMISSION_ENABLED is false.
```

Dashboard pages:

| Page/API | Production function | Runs live pipeline? |
| --- | --- | --- |
| `/api/trader-scanner` | `runTraderScanner` | Yes, live IEX, paper credential overlay |
| `/api/trader-entry` | `checkTraderEntry` | Yes, current-session IEX bars, paper credential overlay |
| `/api/trader-exit` | `buildTraderExitPlan` | Yes, from `entry.json` or query flags |
| `/api/trader-timemachine` | `runTimemachine` | Yes, but default env credentials; currently `auth_rejected` |
| `/api/trader-risk` | `assessFromFiles` | Reads local files only |
| `/api/trader-paperbudget` | `inspectPaperBudgetConfig` | Config/state only; does not size a trade |
| `/api/trader-integration` | saved `integration.json` | No |
| `/api/trader-papervalidation` | saved validation state | No |
| `/api/trader-paperbroker` | saved broker state | No |
| `/api/trader-paperreadiness` | saved readiness state | No |
| `/api/trader-market-monitor` | saved monitor state | Worker runs the live cycle |

Handoff notes:

- Scanner bullish matches are adapted to Entry setup `orb`. Scanner prices are not copied into the trigger.
- Bearish matches stop. Later stages are long-only.
- `trader/scanner.json` is written by integration and is not read by later modules.
- Entry, Exit, TimeMachine, Budget, and Risk communicate through `trader/*.json` files.
- Integration dashboard does not rerun the pipeline.

## 4. Real-data vs fixture/mock distinction

| Evidence | Kind | What it proves |
| --- | --- | --- |
| Phase 36 / 54 / 55 / this audit scanner GETs | Live Alpaca IEX | Scanner fetch and evaluation work on real daily data |
| Phase 39 / 40 Entry replay | Real historical IEX 5-minute bars | Entry trigger logic on completed historical sessions |
| This audit TSLA Entry GET | Live current-session IEX | Entry can detect a real ORB trigger. Not a scanner candidate |
| Phase 41 reel / fixture Exit | Fixture and explicit flags | Exit math and refusals |
| This audit Exit GET | Live plan from current `entry.json` | Exit can compute stop/target from a real trigger |
| Phase 42 live TimeMachine | Real Alpaca IEX 5-minute history, 2026-12-18 plan | Simulation and historical replay once worked with then-valid credentials |
| Phase 42 reel TimeMachine | Yahoo fixture | Methodology only |
| Phase 43 / 44 Budget and Risk examples | Fixture config and files | Sizing and risk rules |
| Phase 45 integration success | Fixture scanner, offline Entry, offline TimeMachine, example $5,000 account | Wiring only. **Fixture, not live** |
| Phase 48 / 52 paper account GETs | Real Alpaca Paper account | Account read and reconciliation |
| Phase 53 fully passing proposal | Fixture + mocked paper GET | Test evidence only |
| Phase 52–55 live monitor | Live IEX, no candidate | No-setup path only |
| This audit tests, 26 files / 403 tests | Mostly fixtures and mocks | Implementation regression, not live E2E |

Phase 45 fixture success must not be cited as a genuine historical or live pipeline pass.

## 5. Independent module checks from this audit

Observation time for the live GETs: about 2026-12-23T17:06Z / 12:06 ET. Cash session open.

### Scanner

GET `/api/trader-scanner` returned provider `alpaca_iex`, feed `iex`, credential source `paper`, 20 scanned, `NO_SETUP_FOUND`, freshness `fresh`, latest completed candle `2026-12-22T05:00:00.000Z`. Issues: UNH and HD `stale_quote`. Orders false.

This matches Phase 55: live scanner works; remaining stale quotes are genuine ages over 15 seconds.

### Entry

GET `/api/trader-entry?symbol=TSLA&write=0` returned a live IEX result:

- status `triggered`
- date 2026-12-23
- reason: the 11:00 bar closed above the range high
- price 391.78
- `late: true`

Late-trigger handling is present: a trigger remains `triggered`, and `late` is set when the clock is more than one bar after the trigger close. After 15:30 ET with no trigger, status becomes `expired`.

This TSLA trigger is independent of the scanner. The saved monitor candidate count remained 0.

### Exit

Default GET `/api/trader-exit` planned from the current TSLA entry:

- date 2026-12-23
- entry 391.78
- opening-range midpoint stop 388.85
- default 2R target 397.64
- flat-by 15:55

Show mode still reports the saved plan: TSLA 2026-12-18, entry 391.27, stop 380.91, target 401.63, 1R. The dashboard GET does not write `plan.json` unless `write=1`.

### TimeMachine

GET `/api/trader-timemachine` returned HTTP 200, `error: auth_rejected`, `result: null`.

Confirmed cause from source: the TimeMachine API passes `process.env` without `selectPaperIexEnv`. `.env` does not set `ALPACA_MARKET_DATA_CREDENTIAL_SOURCE`. Default credential source is therefore `market_data`. Phase 50 recorded HTTP 401 for that key pair and HTTP 200 for the paper pair. Scanner and Entry dashboard routes overlay paper credentials. TimeMachine and Exit dashboard routes do not.

The live monitor path overlays paper credentials before PaperReadiness and Integration, so a future live candidate might fetch TimeMachine history with paper keys. That path has not been live-exercised.

### Budget

`trader/config.json` currently contains the approved paper limits: budget 10000, max loss 50, max position 20%, max order 2000, cash buffer 20%, max daily loss 150, max trades 3, max concurrent 3, 20 allowed symbols.

GET `/api/trader-paperbudget` returned configuration status `VALID`.

`sizeTrade` uses whole shares only: floor of max-loss, position-cap, max-order, and cash-after-buffer share counts. No live proposed order exists.

### Risk

GET `/api/trader-risk` returned `assessment: null` and `no orders file (run trader-budget first) at trader/orders.json`.

That is fail-closed behavior. It is not a live PASS or BLOCK assessment.

Required files currently absent:

- `trader/orders.json`
- `trader/portfolio.json`
- `trader/prices.json`
- `trader/state/broker.json`
- `trader/state/risk.json`
- `trader/timemachine.json`

Integration stops at Risk if broker, portfolio, or prices files are missing. This audit found no production writer for `portfolio.json`, `prices.json`, or `state/broker.json`.

### PaperValidation

Dashboard GET shows saved verdict `BLOCK`, reason `no scanner setup. Entry was not considered.`, reconciliation `MATCHED`, paper verified true. Saved sync time is 2026-12-23T05:55:36Z. The dashboard reports `snapshot_fresh: true` from saved state and does not refresh the account.

Live monitor state during this audit had a fresh paper account snapshot at 2026-12-23T17:06:10Z, cash 100000, not stale.

Confirmed implementation detail: PaperBroker stamps `retrieved_at` from the caller `nowMs`, so the 60-second freshness check does not measure wall-clock fetch age.

### PaperBroker

Dashboard GET shows ALPACA PAPER, paper verified, ACTIVE, cash 100000, equity 100000, buying power 200000, 0 positions, 0 open orders, `submission_enabled: false`, last saved sync 2026-12-23T05:55:27Z.

Production `runTraderPaperBroker` builds the client with `allowSubmit: false`. `TRADER_PAPER_ORDER_SUBMISSION_ENABLED` is hardcoded `false`.

The live monitor does perform paper-account GETs. The PaperBroker dashboard itself reads saved state.

Account identifiers are omitted from this report.

## 6. End-to-end evidence

**No genuine historical or live market-data example has passed through the entire pipeline.**

What exists:

1. Live scanner and monitor runs that stop at `NO_SETUP_FOUND` / `NO_CANDIDATE`.
2. Independent module evidence for Entry, Exit, and an earlier TimeMachine run.
3. Phase 45 fixture pipeline success. **This is a fixture.**

What prevents a real historical end-to-end test today:

1. Recent live sessions produced no genuine scanner setup, so the orchestrator never started Entry.
2. Saved `trader/integration.json` is the overnight 05:55:36Z failure at scanner.
3. A real TSLA Entry trigger exists, but the pipeline requires a scanner match first. Using that trigger as a pipeline candidate would be substituting a non-scanner setup.
4. TimeMachine dashboard authentication currently fails with the default market-data credentials.
5. Risk cannot assess a live order because `orders.json` and the required portfolio/prices/broker files are missing.
6. PaperValidation has never received a live Risk PASS from a genuine candidate.
7. PaperBroker submission is disabled, so even a fully passing proposal could not become a trade without a later explicit authorization. That disablement is required and is not itself a defect.

Smallest next verification task:

Run one read-only historical replay of a past session in which the unchanged production scanner would have reported a genuine bullish setup, using real Alpaca IEX daily and 5-minute bars, and record whether Entry through Risk can complete. Do not fabricate a setup. Do not submit an order. If no such historical scanner match can be found under the current rules, stop and report that limitation.

## 7. Confirmed bugs and unresolved failures

Confirmed:

1. **TimeMachine dashboard `auth_rejected`.** Reproduced in this audit. Dashboard TimeMachine does not use the paper IEX credential overlay.
2. **Risk cannot run on current production files.** `trader/orders.json` is missing. Integration also requires `portfolio.json`, `prices.json`, and `state/broker.json`, which are missing, and no production writer was found.
3. **Saved pipeline artifacts are stale or mismatched.** `entry.json` is TSLA 2026-12-23. `plan.json` is TSLA 2026-12-18. Integration/PaperValidation/PaperBroker saved states are from overnight 05:55Z.
4. **PaperValidation and PaperBroker dashboards display saved state**, including an overnight `snapshot_fresh` flag, rather than a fresh GET.
5. **Opening-range forming can be recorded as blocked, not waiting.** Failed Entry stages store `freshness: null`. The RANGE_FORMING reason text does not match the waiting regex. Only `CANDIDATE_WAITING` is retried for the same daily candle. This is a code-path finding. It has not been live-exercised because no scanner candidate appeared.
6. **Default Entry dashboard GET writes `trader/entry.json`.** This audit used `write=0`. The production UI does not send `write=0`.
7. **PaperValidation local-state age gate is 15 minutes.** Phase 52 already needed a PaperBroker sync before reconciliation matched. The monitor refreshes the paper account snapshot, but this audit did not find a monitor refresh of local PaperBroker state.

Unresolved / not live-verified:

- Live candidate retry, Entry, Exit, TimeMachine, Budget, Risk, and PaperValidation handoff
- Live TimeMachine on the monitor paper-credential path
- Live whole-share order proposal
- Live Risk PASS or BLOCK on a genuine order
- Live `DRY_RUN_PASS`
- Any paper order lifecycle, which remains correctly unsubmitted

Hypothesis, not confirmed: the missing Risk input files would stop the first genuine live candidate even if scanner, Entry, Exit, TimeMachine, and Budget succeeded.

## 8. Ready for a genuine Alpaca Paper trade?

**No.**

Reasons:

- No genuine scanner candidate has reached a fully passing proposal.
- TimeMachine dashboard authentication currently fails.
- Risk inputs required by the production integration path are missing.
- PaperValidation has no live `DRY_RUN_PASS`.
- Submission remains disabled, and this audit did not authorize enabling it.

A later genuine candidate would still need every existing gate, a fresh paper reconciliation, and a separate explicit user authorization before any paper order could be considered.

## 9. Tests run in this audit

```text
npx vitest run
  tests/trader-scanner.test.ts
  tests/trader-scanner-acceptance.test.ts
  tests/trader-scanner-calibration.test.ts
  tests/trader-scanner-detection-validation.test.ts
  tests/trader-scanner-iex-activation.test.ts
  tests/trader-scanner-provider.test.ts
  tests/trader-entry.test.ts
  tests/trader-entry-replay.test.ts
  tests/trader-entry-walk-forward.test.ts
  tests/trader-exit.test.ts
  tests/trader-timemachine.test.ts
  tests/trader-budget.test.ts
  tests/trader-budget-config.test.ts
  tests/trader-risk.test.ts
  tests/trader-integration.test.ts
  tests/trader-papersim.test.ts
  tests/trader-paperbroker.test.ts
  tests/trader-papervalidation.test.ts
  tests/trader-paperreadiness.test.ts
  tests/trader-market-monitor.test.ts
  tests/trader-monitoring-dashboard.test.ts
  tests/trader-observation.test.ts
  tests/trader-phase52-paper-readiness.test.ts
  tests/trader-phase52-4-session-validation.test.ts
  tests/trader-phase53-paper-readiness.test.ts
  tests/trader-alpaca-auth.test.ts
```

Result: **26 files, 403 tests, 403 passed.**

These tests are mostly fixture and mock evidence. They do not replace live end-to-end verification.

## 10. Safety confirmation

- Production code and configuration were not modified.
- Strategies, thresholds, budget, and risk were not changed.
- No order was submitted, cancelled, or modified.
- No candidate was fabricated.
- `.env` and credentials were not modified.
- Forex, OANDA, JForex, and Dukascopy were not touched.
- No commit or push was made.
- No later phase was started.
