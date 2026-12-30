# PHASE 47 — Trader-PaperBroker

Run window: 2026-12-23.  
Scope: add a paper-only Alpaca PaperBroker adapter that can identify and read an Alpaca Paper account, validate and prepare Risk-PASS orders, and reconcile broker state.  
This phase implements paper-order submission capability in code. Submission remained disabled. No paper order was submitted, modified, or cancelled during implementation, testing, or initial deployment.

Existing Trader modules were not rewritten. Forex, OANDA, risk limits, execution flags, `.env`, PaperSim state, and `trader/config.json` were not changed. No API key or secret was printed, logged, or written to this report.

A Risk PASS is not execution authorization. `orderAuthorized` remains false.

## 1. Architecture

Tradexa remains Node.js + TypeScript. PaperBroker is a separate module under `src/trader-paperbroker/`.

```text
dedicated paper credentials + paper-only config
        → GET https://paper-api.alpaca.markets
        → verify PAPER account, cash, buying power, positions, orders
        → persist trader/paperbroker/state.json
orders.json + risk.json + plan.json + paper account
        → validate PASS, fingerprint, date, bracket, buying power, duplicates
        → prepare bracket payload with deterministic client_order_id
        → submission remains disabled unless later separately authorized
```

PaperBroker never creates an order from a scanner signal alone. The existing pipeline must already have produced a proposed order and a Risk assessment.

Read-only GETs used by the adapter:

- `GET /v2/account`
- `GET /v2/positions`
- `GET /v2/orders?status=open&nested=true`
- `GET /v2/orders?status=closed&nested=true&limit=50`
- `GET /v2/orders:by_client_order_id?client_order_id=...`

`POST /v2/orders` exists only on the disabled submission path. Production transport and the production client keep `allowSubmit` false. The live host `https://api.alpaca.markets` is rejected.

## 2. API endpoints and credential separation

Trading traffic is hard-restricted to `https://paper-api.alpaca.markets`.

PaperBroker reads only:

- `ALPACA_PAPER_API_KEY_ID`
- `ALPACA_PAPER_SECRET_KEY`

It does not read `ALPACA_API_KEY_ID` or `ALPACA_API_SECRET_KEY`. Market-data credentials are not reused automatically.

Rejected cases:

- live host or `ALPACA_TRADING_BASE_URL=https://api.alpaca.markets`
- any unexpected trading host
- `STOCK_LIVE_TRADING=true` or `ALPACA_LIVE_TRADING=true`
- missing or malformed paper credentials

GET requests use a timeout and a bounded retry. POST is never retried. If a timeout occurs after a submission may have reached Alpaca, the outcome is marked `UNKNOWN` and later reconciled by `client_order_id`.

Secrets are not persisted. Error text is redacted if a credential value appears.

## 3. Account connectivity results

Local `.env` currently has market-data Alpaca keys and does not have `ALPACA_PAPER_API_KEY_ID` or `ALPACA_PAPER_SECRET_KEY`. Those market-data keys were not used for PaperBroker.

CLI results:

- `npx tsx scripts/trader-paperbroker.ts --sync` exited 1 because `trader/paperbroker/config.json` is absent. Paper-only config is required.
- The same CLI against an isolated temp directory with paper-only config exited 1 because dedicated paper credentials are missing. Market-data credentials were not reused.

No live paper-account GET was made in this run. Tests used mocked HTTP responses. A later read-only sync can succeed only after dedicated paper credentials and `trader/paperbroker/config.json` are supplied by the user.

Account verification requires a complete snapshot. Missing cash, buying power, or equity is not treated as zero. The account number must start with `PA`, status must be `ACTIVE`, and the environment is labeled `ALPACA PAPER`. If that cannot be verified, PaperBroker fails closed.

## 4. Order preparation and approval design

An order can be prepared only when:

- the Risk verdict is `PASS`
- the Risk fingerprint matches the current proposed order
- the Risk date matches the current New York trading date
- the plan still matches the order prices
- the account is verified as ALPACA PAPER and is not blocked
- quantity, buying power, stop, target, and bracket fields are valid
- no duplicate `client_order_id` or existing open broker order is present

Supported format: existing long-only US stock brackets from Trader-Budget. Entry, stop, target, and quantity are copied, not rewritten.

Deterministic client order ID:

```text
txpb-YYYYMMDD-<order fingerprint>
```

Approval, when later recorded, is bound to symbol, side, quantity, order type, entry/limit, stop, target, Risk fingerprint, order fingerprint, and New York trading date. Any change invalidates the approval. Bulk automatic submission is not available. Dashboard GET and background tasks cannot submit.

During this phase, no approval was created for a real order.

## 5. Submission status

Submission remains disabled.

- `TRADER_PAPER_ORDER_SUBMISSION_ENABLED = false`
- config `submission_enabled` defaults to false
- production client `allowSubmit` is false
- production fetch transport rejects POST
- CLI `--submit` reports `SUBMISSION_DISABLED` and does not call the order endpoint

Tests that exercise the adapter used mocked HTTP and a test-only enable flag. Those tests did not enable production flags and did not call the real network.

`orderAuthorized` remains false even after a mocked accepted order. A submitted order is not assumed filled. Bracket protection is not treated as active until broker child orders confirm it.

## 6. Reconciliation behavior

PaperBroker tracks `NEW`, `ACCEPTED`, `PENDING_NEW`, `PARTIALLY_FILLED`, `FILLED`, `PENDING_CANCEL`, `CANCELED`, `REJECTED`, `EXPIRED`, and `UNKNOWN`.

Reconciliation records submitted quantity, filled quantity, average fill price, remaining quantity, broker order ID, client order ID, timestamps, child stop/target orders, and position changes. Unknown outcomes are looked up by `client_order_id`. Discrepancies are persisted rather than silently repaired.

State lives in `trader/paperbroker/`, separate from `trader/portfolio.json`, `trader/state/broker.json`, and PaperSim. Writes are atomic and checksummed. Corrupt JSON, an unrecognized schema, or a checksum mismatch fails closed. State is not silently reset.

## 7. Tests and exact results

`npx vitest run tests/trader-paperbroker.test.ts`  
Result: 1 file, 35 tests, 35 passed, 0 failed. Exit code 0.

| # | Scenario | Result |
| --- | --- | --- |
| 1 | Valid paper connection | PAPER account verified from mock GET |
| 2 | Missing credentials | failed closed; market-data keys unused |
| 3 | Invalid credentials | rejected |
| 4 | Live endpoint rejected | rejected |
| 5 | Unexpected host rejected | rejected |
| 6 | Paper account verified | `PA` account number accepted |
| 7 | Account blocked | failed closed |
| 8 | Missing account snapshot | not treated as zero |
| 9 | Risk BLOCK | not prepared |
| 10 | Missing risk file | failed closed |
| 11 | Stale Risk verdict | failed closed |
| 12 | Changed order fingerprint | failed closed |
| 13 | Changed plan | failed closed |
| 14 | Insufficient buying power | rejected; quantity unchanged |
| 15 | Duplicate client order ID | rejected |
| 16 | Existing broker order detected | rejected |
| 17 | Missing stop | rejected |
| 18 | Invalid bracket | rejected |
| 19 | Submission disabled by default | no POST |
| 20 | Submission flag absent | disabled |
| 21 | Explicit approval required | mocked submit blocked |
| 22 | Modified order invalidates approval | approval invalidated |
| 23 | Wrong account environment | failed closed |
| 24 | Successful mocked submission | ACCEPTED, fill not assumed |
| 25 | Broker rejection | REJECTED |
| 26 | Network timeout | UNKNOWN, one POST only |
| 27 | Unknown submission outcome | persisted UNKNOWN |
| 28 | Reconciliation after timeout | looked up by client_order_id |
| 29 | Partial fill | PARTIALLY_FILLED 3/8 |
| 30 | Full fill | FILLED; protection only after legs |
| 31 | Canceled order | CANCELED |
| 32 | Rejected order | REJECTED |
| 33 | Restart recovery | prepared state reloaded, no submit |
| 34 | Corrupted persistence | failed closed, no reset |
| 35 | No real network submission | tests used mock GET only |

Related Trader, integration, and PaperSim tests:

`npx vitest run tests/trader-paperbroker.test.ts tests/trader-papersim.test.ts tests/trader-integration.test.ts tests/trader-scanner.test.ts tests/trader-scanner-acceptance.test.ts tests/trader-scanner-calibration.test.ts tests/trader-scanner-detection-validation.test.ts tests/trader-scanner-iex-activation.test.ts tests/trader-scanner-provider.test.ts tests/trader-entry.test.ts tests/trader-entry-replay.test.ts tests/trader-entry-walk-forward.test.ts tests/trader-exit.test.ts tests/trader-timemachine.test.ts tests/trader-budget.test.ts tests/trader-risk.test.ts`  
Result: 16 files, 240 tests, 240 passed, 0 failed. Exit code 0.

Dashboard regression:

`npx vitest run tests/dashboard.test.ts tests/dashboard-localhost-only.test.ts tests/dashboard-tailscale.test.ts tests/operations.test.ts`  
Result: 4 files, 19 tests, 19 passed, 0 failed. Exit code 0.

- `npx tsc --noEmit` exited 0
- `npm run build` exited 0

## 8. Dashboard behavior

The Trader PaperBroker page is read-only. It labels the account as ALPACA PAPER and shows environment, account status, cash, buying power, equity, open positions, open orders, filled orders, partial fills, rejected orders, last successful synchronization, and reconciliation discrepancies.

The page has no submit, approve, execute, cancel, or modify controls. `GET /api/trader-paperbroker` returns 200. `POST /api/trader-paperbroker` returns 405.

Browser verification: the page rendered the empty ALPACA PAPER state, submission enabled false, and the read-only note. The Trader PaperSim page still loaded. No live paper snapshot was available because dedicated paper credentials are unset.

## 9. Safety confirmation

- No live API endpoint was used.
- No live credentials were used.
- No real-money trading was enabled.
- No actual paper order was submitted during Phase 47.
- Submission remains disabled.
- No bulk or background submission was added.
- Execution flags were not changed.
- `orderAuthorized` remains false.
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
- Forex/OANDA code and state were not changed.
- Existing risk limits were not modified.
- `.env` and API credentials were not modified.
- PaperSim state was not modified.
- A Risk PASS was not converted into actual order authorization.

## 10. CLI usage examples

Create `trader/paperbroker/config.json`:

```json
{
  "paper_only": true,
  "submission_enabled": false,
  "endpoint": "https://paper-api.alpaca.markets"
}
```

Set dedicated paper credentials only in the local gitignored environment. Do not reuse market-data keys.

Read-only sync:

```text
npx tsx scripts/trader-paperbroker.ts --sync
```

Prepare orders after Risk PASS:

```text
npx tsx scripts/trader-paperbroker.ts --prepare --now "2026-10-19 10:36"
```

Reconcile unknown outcomes:

```text
npx tsx scripts/trader-paperbroker.ts --reconcile
```

`--submit` currently reports that submission is disabled and does not call Alpaca.

## 11. Known limitations

- Dedicated paper credentials are not present in the local environment, so this run could not read a live Alpaca Paper account.
- PaperBroker prepares long-only US stock brackets only.
- Dashboard GET reads saved state and does not itself call Alpaca.
- Production submission stays disabled until a later, separate user authorization.
- Paper account verification depends on an Alpaca paper account number starting with `PA`.
- Tests used mocked HTTP. They do not prove live paper connectivity.
- This phase does not start Phase 48.

## 12. Files

Created:

- `src/trader-paperbroker/errors.ts`
- `src/trader-paperbroker/types.ts`
- `src/trader-paperbroker/paths.ts`
- `src/trader-paperbroker/config.ts`
- `src/trader-paperbroker/persist.ts`
- `src/trader-paperbroker/parse.ts`
- `src/trader-paperbroker/transport.ts`
- `src/trader-paperbroker/client.ts`
- `src/trader-paperbroker/validate.ts`
- `src/trader-paperbroker/prepare.ts`
- `src/trader-paperbroker/approval.ts`
- `src/trader-paperbroker/submit.ts`
- `src/trader-paperbroker/reconcile.ts`
- `src/trader-paperbroker/run.ts`
- `src/trader-paperbroker/report.ts`
- `src/trader-paperbroker/cli.ts`
- `src/trader-paperbroker/dashboard.ts`
- `src/trader-paperbroker/index.ts`
- `scripts/trader-paperbroker.ts`
- `tests/trader-paperbroker.test.ts`
- `tests/fixtures/trader-paperbroker/config.example.json`
- `PHASE_47_TRADER_PAPERBROKER_REPORT.md`

Modified:

- `src/web/api.ts`
- `src/web/public/index.html`
- `src/web/public/app.js`
- `.gitignore`
- `.env.example`
