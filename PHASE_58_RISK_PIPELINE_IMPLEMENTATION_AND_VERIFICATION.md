# PHASE 58 — Complete Risk Pipeline Implementation and Verification

Verification window: 2026-12-25.  
Scope: make Trader-Risk and Trader-PaperValidation operational from genuine live Paper inputs, while keeping historical replay fail-closed.  
This phase did not submit, cancel, or modify any Alpaca order. Execution and authorization flags stayed disabled. Strategy thresholds, the approved `$10,000` allocation, and risk limits were not changed. `.env` and credentials were not modified. Forex, OANDA, JForex, and Dukascopy were not touched. Nothing was committed or pushed. Phase 59 was not started.

Confirmed findings are labeled separately from remaining limitations.

## 1. Executive summary

Phase 57 stopped at Trader-Risk because production Risk required `portfolio.json`, `prices.json`, and `state/broker.json`, and no production writer created those files.

Phase 58 implemented those writers, connected them to the live Paper pipeline, and kept historical replay from substituting today's paper account.

Live verification at `2026-12-25T11:01:33Z`:

- Production writers created `trader/portfolio.json`, `trader/prices.json`, and `trader/state/broker.json` from fresh Alpaca Paper and IEX snapshots.
- PaperBroker reconciliation was `MATCHED`.
- Risk produced a genuine assessment of the Phase 57 PG order using those live inputs. The verdict was `BLOCK` because 2026-12-25 is the NYSE Christmas holiday.
- PaperValidation executed, passed account and reconciliation, and returned an evidence-backed `BLOCK` because the live Scanner found `NO_SETUP_FOUND`.
- Historical PG 2026-10-16 replay again passed Scanner through Budget, then failed closed at Risk because historical portfolio and broker evidence are unavailable. Today's `$100,000` account was not substituted.
- Dashboard TimeMachine and production TimeMachine now select paper IEX credentials in-process. Default market-data keys still return `auth_rejected`.

Final classification: **COMPLETE_SUCCESS**

The Risk and PaperValidation pipeline is operational for live Paper inputs. A genuine Alpaca Paper trade is still not authorized. Live Risk did not PASS, and no order was submitted.

## 2. Root causes discovered

| Failure | Root cause |
| --- | --- |
| Risk could not run | No production writer created `portfolio.json`, `prices.json`, or `state/broker.json`. PaperBroker state lives at `trader/paperbroker/state.json` and uses a different schema from Risk's `{ orders: [...] }`. |
| Integration refused Risk | Integration treated missing Risk input files as fail-closed, which was correct, but nothing populated them from Alpaca Paper or IEX. |
| Historical PaperValidation used current account | PaperValidation always fetched the current paper account and stamped `retrieved_at` from the caller clock. A 2026-10-16 replay therefore received today's `$100,000` snapshot. |
| Dashboard TimeMachine `auth_rejected` | `ALPACA_MARKET_DATA_CREDENTIAL_SOURCE` is unset in the local environment, so the default market-data key pair is used. Those keys are rejected. Paper IEX credentials succeed. Dashboard Scanner and Entry already overlay paper IEX credentials; TimeMachine did not. |
| Production TimeMachine `auth_rejected` | The TimeMachine CLI, Integration network path, and PaperValidation network path used `process.env` without the paper IEX overlay. |
| Observation reconciliation test regression | PaperValidation now auto-syncs stale local PaperBroker state. A seeded stale sync was refreshed, reconciliation became `MATCHED`, and the fixture candidate became `READY_FOR_EXPLICIT_PAPER_AUTHORIZATION`. The test needed a real discrepancy that a read-only sync cannot erase. |

## 3. Source of truth for every input

| Input | Live Paper source of truth | Historical replay source of truth |
| --- | --- | --- |
| Portfolio cash, equity, buying power, positions, open orders | Fresh Alpaca Paper account GET | Unavailable. Today's paper account is not used. |
| Allocated budget | Approved `trader/config.json` budget `$10,000` | Same approved config, when a historical run reaches Budget |
| Market prices | Fresh Alpaca IEX quotes, with latest-bar fallback | Genuine completed IEX 5-minute close for the replay clock |
| Broker activity | Tradexa PaperBroker state after a GET-only sync, translated into Risk `{ orders: [...] }` | Unavailable. Empty broker activity is not invented. |
| PaperBroker local state | `trader/paperbroker/state.json` after read-only sync | Not substituted from today's account |
| Orders assessed by Risk | Previous Budget output | Previous Budget output from the historical replay |
| TimeMachine IEX bars | Paper IEX credential overlay | Same overlay when network historical bars are fetched |

Live mode rejects a clock more than 15 minutes from `Date.now()`. Historical mode never writes live portfolio or broker state.

## 4. Writer and persistence behavior

`writeLiveRiskInputs` in `src/trader-risk/inputs.ts`:

1. Refuses a historical clock.
2. Runs PaperBroker `sync` with GET only.
3. Fetches a fresh paper account, positions, and open orders.
4. Fails closed if PaperBroker state is missing after sync, or if local account identity does not match the fresh paper account.
5. Writes `portfolio.json` with `source: alpaca_paper`, `retrieved_at`, cash, equity, buying power, allocated budget, positions, and open orders.
6. Writes `prices.json` from Alpaca IEX for the scanner universe plus open positions. During an open session, a stale IEX price fails closed. During a closed session, the last genuine IEX price may be persisted and marked `stale`.
7. Writes `state/broker.json` from reconciled PaperBroker open and filled orders.
8. Leaves `ordersEnabled`, `executionAvailable`, `liveTrading`, and `orderAuthorized` false.

`writeHistoricalRiskPrices`:

- Writes only a genuine completed IEX 5-minute close.
- Does not write portfolio or broker state.
- Does not invent a price if no completed bar exists.

Integration live network runs call the live writers before Budget and Risk. Historical network runs write historical prices only, then fail closed if portfolio or broker evidence is missing.

PaperValidation:

- Defaults to live mode.
- Historical mode returns `BLOCK` without fetching today's account.
- Missing or stale local PaperBroker state is refreshed with a read-only sync unless `syncBroker: false`.
- Real discrepancies still fail closed.

CLI: `npx tsx scripts/trader-risk-inputs.ts` writes live inputs. `--historical --symbol PG --now ...` writes historical prices only.

## 5. Code changes and affected files

Created:

- `src/trader-risk/inputs.ts` — live and historical Risk input writers, mode resolution, historical limitation
- `src/trader-risk/inputsCli.ts` — CLI for the writers
- `scripts/trader-risk-inputs.ts` — dotenv entry point
- `tests/trader-risk-inputs.test.ts` — writer, historical refusal, Risk assessment, and dashboard credential tests

Modified:

- `src/trader-risk/index.ts` — export writers
- `src/trader-integration/run.ts` — prepare live or historical Risk inputs; overlay paper IEX credentials; historical limitation only for explicit historical or live-clock-historical network non-fixture runs
- `src/trader-papervalidation/run.ts` — `inputMode`; historical refusal; read-only stale-state sync; paper IEX overlay
- `src/trader-paperreadiness/run.ts` — pass `inputMode: "live"`
- `src/web/api.ts` — dashboard TimeMachine uses `selectPaperIexEnv`
- `src/trader-timemachine/cli.ts` — production TimeMachine uses `selectPaperIexEnv`
- `tests/trader-papervalidation.test.ts` — missing-local test keeps `syncBroker: false`; added sync-recovery and historical-refusal tests
- `tests/trader-observation.test.ts` — failed-reconciliation case now seeds a missing broker order instead of a stale sync that auto-recovery would refresh
- `tests/trader-timemachine.test.ts` — production TimeMachine paper IEX credential-source test

Live production files written by verification, not deleted:

- `trader/portfolio.json`
- `trader/prices.json`
- `trader/state/broker.json`
- refreshed `trader/paperbroker/state.json` from GET-only sync

`trader/orders.json` remains absent because the live Scanner found no setup. Existing user data was not deleted.

## 6. Before and after failures

| Check | Phase 57 / before | Phase 58 / after |
| --- | --- | --- |
| `trader/portfolio.json` | missing | written from Alpaca Paper |
| `trader/prices.json` | missing | written from Alpaca IEX |
| `trader/state/broker.json` | missing | written from PaperBroker |
| Direct Risk | `no portfolio at .../portfolio.json` | genuine assessment using written inputs |
| Integration Risk gate | `no broker state at .../state/broker.json` | live path consumes written broker state; historical path reports missing historical evidence |
| PaperValidation reconciliation | `no local PaperBroker state is available for reconciliation` | `MATCHED` after read-only sync |
| Historical PaperValidation | fetched today's `$100,000` account | `BLOCK`; account not fetched; today's account not substituted |
| Dashboard TimeMachine | default market-data keys, `auth_rejected` | paper IEX overlay, `source: alpaca_iex` |
| Production TimeMachine CLI | default market-data keys | paper IEX overlay, `source: alpaca_iex` |

## 7. Actual account and market-data provenance

Live snapshot retrieved at `2026-12-25T11:01:33Z`. Account identifiers are omitted.

Portfolio:

| Field | Value |
| --- | --- |
| Source | `alpaca_paper` |
| Mode | `live` |
| Cash | `100000` |
| Equity | `100000` |
| Buying power | `200000` |
| Allocated budget | `10000` |
| Positions | 0 |
| Open orders | 0 |
| Retrieved at | `2026-12-25T11:01:33Z` |

The paper account cash is `$100,000`. The approved trading allocation remains `$10,000`.

Prices:

| Field | Value |
| --- | --- |
| Source | `alpaca_iex` |
| Feed | `iex` |
| As of | `2026-12-25T11:01:45Z` |
| Symbols written | 20 watchlist symbols |
| PG price | `174.765` |
| PG quote time | `2026-12-24T18:00:00.018634173Z` |
| PG freshness | `stale` |

The market was closed for Christmas Day, so live IEX quotes were last-session quotes. Risk did not use the stale PG price.

Broker:

| Field | Value |
| --- | --- |
| Source | `trader-paperbroker` |
| As of | `2026-12-25T11:01:33Z` |
| Last successful sync | `2026-12-25T11:01:33Z` |
| Risk orders | 0 |
| PaperBroker positions | 0 |
| PaperBroker open orders | 0 |
| `networkSubmitCalled` | false |

Historical PG price written for the Phase 57 clock:

| Field | Value |
| --- | --- |
| Mode | `historical` |
| Source | `alpaca_iex` |
| PG completed 5-minute close | `159.395` |
| Bar start | `2026-10-16T13:45:00.000Z` |
| Price timestamp | `2026-10-16T13:50:00.000Z` |

No historical portfolio, cash, positions, or orders were reconstructed.

## 8. End-to-end verification

### 8.1 Historical PG regression from Phase 57

Replay clock: `2026-10-16 09:50 America/New_York`. Isolated work directory. Genuine Alpaca IEX data.

| Stage | Result | Evidence |
| --- | --- | --- |
| Scanner | passed | PG breakout, scanner session 2026-10-15 |
| Entry | passed | 2026-10-16 09:50, 9:45 bar closed above the range high |
| Exit | passed | plan fingerprint `a478831b7781abc0` |
| TimeMachine | passed | `alpaca_iex`; leans toward the target |
| Budget | passed | order fingerprint `eee75acf8514cf9d` |
| Risk | failed closed | historical portfolio and broker evidence unavailable; today's paper account was not substituted |
| PaperValidation | `BLOCK` | historical account evidence required; `accountPresent: false` |

This is the required historical separation. It is not a fabricated historical Risk PASS.

### 8.2 Live Paper account, writers, Risk, and PaperValidation

Live Scanner at `2026-12-25T11:01:33Z`: `NO_SETUP_FOUND`. Latest completed daily candle `2026-12-24T05:00:00.000Z`. No live candidate was invented.

Live Risk used the genuine Phase 57 PG order and the freshly written live inputs:

- Verdict: `BLOCK`
- Reason: `window: the market is closed today (NYSE holiday: Christmas Day, Fri 2026-12-25 06:01 New York)`
- Warning: PG price older than 15 minutes, not used
- Cash after: `100000`
- `ordersEnabled`: false

That is a genuine Risk assessment. It is not a PASS, and it is not a missing-file failure.

Live PaperValidation:

- Account: passed, cash `100000`, equity `100000`, retrieved `2026-12-25T11:01:33Z`
- Reconciliation: `MATCHED`
- Snapshot fresh: true
- Scanner: blocked, `no scanner setup. Entry was not considered.`
- Verdict: `BLOCK`
- `ordersEnabled`: false
- `orderAuthorized`: false

Dashboard PaperValidation showed the same saved result: paper verified, fresh snapshot, reconciliation `MATCHED`, last sync `2026-12-25T11:01:33Z`, verdict `BLOCK`. Dashboard Risk correctly reported `no orders file (run trader-budget first) at trader/orders.json` because no live Budget order exists.

Account reconciliation and input persistence were verified without requiring a live market candidate.

## 9. TimeMachine authentication result

Default environment, no overlay:

- Result: `auth_rejected`
- Cause: unset `ALPACA_MARKET_DATA_CREDENTIAL_SOURCE` selects the market-data key pair

Paper IEX overlay, in-process only:

- Result: success
- Bars: 121
- Source: `alpaca_iex`
- Feed: `iex`

Dashboard `GET /api/trader-timemachine?provider=alpaca&seed=19&replays=10000`:

- HTTP 200
- Source `alpaca_iex`, feed `iex`
- Pool 43 full sessions, 2026-10-16 to 2026-12-17
- Orders false, execution false, live false

Dashboard UI TimeMachine page loaded the same IEX result. No `auth_rejected` error was shown.

Production CLI `npx tsx scripts/trader-timemachine.ts run --provider alpaca --json --replays 200`:

- Exit 0
- Source `alpaca_iex`, feed `iex`
- Plan from existing `trader/plan.json` (TSLA 2026-12-18)
- `ordersEnabled`: false

`.env` was not changed. Credentials were not printed.

## 10. Fail-closed behavior

Still intact:

- Missing live Risk files still fail closed.
- Historical replay does not substitute today's account.
- Live Risk input writing refuses a historical clock.
- Open-session stale IEX prices refuse live price writing.
- Risk does not use a stale live price.
- PaperValidation historical mode does not fetch today's account.
- A real PaperBroker discrepancy still blocks READY.
- Missing live `orders.json` still blocks the Risk dashboard.
- Order submission flags remain false.

## 11. Tests, typecheck, and build

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | passed |
| `npm run build` | passed |
| Core trader pipeline tests, 19 files | 333 passed |
| Remaining trader and dashboard tests, 10 files | 86 passed |
| Re-run after TimeMachine CLI overlay, 7 affected files | 152 passed |
| TimeMachine and Risk-input regression files | 21 passed |

New or updated regression coverage includes:

- live writer GET-only snapshots
- historical clock refusal
- historical missing portfolio/broker limitation
- Risk assessment from written live inputs
- PaperValidation stale-state read-only recovery
- PaperValidation historical account refusal
- observation discrepancy that sync cannot erase
- dashboard and production TimeMachine paper IEX credential selection

## 12. Remaining limitations

- Historical portfolio and broker state for 2026-10-16 cannot be reconstructed from legitimate saved evidence. Historical Risk and historical PaperValidation therefore remain fail-closed.
- 2026-12-25 is an NYSE holiday. Live Risk cannot PASS on this date.
- Live IEX quotes are stale because the market is closed. Risk correctly refuses to use them.
- The live Scanner found no setup, so live PaperValidation stops at Scanner. That is an evidence-backed `BLOCK`, not a pipeline wiring failure.
- A Risk `PASS` or PaperValidation `DRY_RUN_PASS` was not produced on the live Christmas clock, and neither result was fabricated.
- Order submission remains disabled. This phase does not authorize a paper trade.

## 13. Final classification

**COMPLETE_SUCCESS**

Every applicable Phase 58 success criterion is satisfied:

- Production writers generate valid portfolio, prices, and broker-state inputs.
- Inputs have validated provenance and timestamps.
- PaperBroker reconciliation succeeds.
- Risk produces a genuine assessment using actual inputs.
- PaperValidation executes and produces an evidence-backed result.
- Fail-closed behavior remains intact.
- TimeMachine dashboard and production TimeMachine use the paper IEX credential source.
- Relevant regression and integration tests pass.
- Typecheck and production build pass.
- No fabricated historical state or synthetic trading success was used.

Tradexa is still **not authorized** to submit an Alpaca Paper order.

## 14. Safety confirmation

- No Alpaca order was submitted, cancelled, or modified.
- `ordersEnabled`, `orderAuthorized`, `executionAvailable`, and paper submission remained false.
- Strategy thresholds were not changed.
- The approved `$10,000` allocation and risk limits were not changed.
- `.env` and credentials were not modified.
- Forex, OANDA, JForex, and Dukascopy were not touched.
- Existing user data was not deleted.
- No commit or push was made.
- Success was not fabricated.
- Phase 59 was not started.
