# PHASE 7 — Alpaca Paper Broker Integration

Date: 2026-12-19
Repository: `E:\Tradexa-main`
Branch: `main`
Previous phases: `PHASE_1_STOCK_DATA_FOUNDATION_REPORT.md` through `PHASE_6_STOCK_RISK_MANAGER_REPORT.md`

Phase 7 adds a separate Alpaca paper-broker adapter under `src/stocks/broker/alpaca/`. It can read paper account, position, order, asset, and fill information through allowlisted GET requests. It constructs order proposals and human-approval records. It does not submit orders.

Forex files and behavior were not changed.

## Architecture

Market-data and trading responsibilities stay separate.

- Trading reads use `https://paper-api.alpaca.markets` only.
- Latest executable quotes use the existing stock market-data provider, which remains on `https://data.alpaca.markets` with feed `iex`.
- The paper adapter does not download historical candles.

Official Alpaca paper endpoints used by the adapter:

- `GET /v2/account` — account summary, cash, buying power, equity
- `GET /v2/positions` — open positions
- `GET /v2/orders?status=open` — open orders
- `GET /v2/orders/{order_id}` — order status and fill fields
- `GET /v2/account/activities/FILL` — fill activities
- `GET /v2/assets/TSLA` — instrument validation

`POST /v2/orders` is not allowlisted and is not called.

The pipeline is:

1. Validate TSLA and the Phase 4 plan/size proposal.
2. Retrieve a fresh paper account snapshot.
3. Retrieve current positions and open orders.
4. Retrieve a fresh executable quote.
5. Evaluate the proposal through `StockRiskManager`.
6. If risk returns `APPROVED`, create a pending human-approval record.
7. Stop. Submission remains disabled.

`APPROVED` is not an order authorization.

## Files created

- `src/stocks/broker/alpaca/types.ts`
- `src/stocks/broker/alpaca/config.ts`
- `src/stocks/broker/alpaca/errors.ts`
- `src/stocks/broker/alpaca/transport.ts`
- `src/stocks/broker/alpaca/parse.ts`
- `src/stocks/broker/alpaca/client.ts`
- `src/stocks/broker/alpaca/proposal.ts`
- `src/stocks/broker/alpaca/approval.ts`
- `src/stocks/broker/alpaca/pipeline.ts`
- `src/stocks/broker/alpaca/persist.ts`
- `src/stocks/broker/alpaca/submit.ts`
- `tests/stock-alpaca-paper-broker.test.ts`
- `PHASE_7_ALPACA_PAPER_BROKER_REPORT.md`

## Files modified

- `src/stocks/storage/store.ts` — added stock-only broker snapshot, proposal, approval, connectivity, and request-log tables.
- `.env.example` — appended commented paper-broker placeholders. No secrets were written.

## Paper-only enforcement

`readAlpacaPaperBrokerConfig()` requires:

- `ALPACA_PAPER_BROKER_ENABLED=true`
- `ALPACA_TRADING_BASE_URL=https://paper-api.alpaca.markets`
- paper credentials from `ALPACA_API_KEY_ID` and `ALPACA_API_SECRET_KEY`

Rejected or blocked cases:

- Live host `https://api.alpaca.markets` → `live_endpoint_rejected`
- Any other trading host → `paper_origin_rejected`
- `STOCK_LIVE_TRADING=true` or `ALPACA_LIVE_TRADING=true` → `live_trading_rejected`
- Missing enable flag, paper URL, or credentials → `PAPER_BROKER_NOT_CONFIGURED`
- Malformed credentials → `invalid_credentials`

The adapter never falls back to a live endpoint. Credentials are not stored in source code. Request logs store method, path, status, and a non-secret detail string. Authorization headers are not persisted.

GET requests time out after 10 seconds. A timed-out or 5xx GET may be retried once. HTTP 429 is not retried. POST is never retried because POST is never sent.

## Risk and approval design

The paper pipeline maps Alpaca account, position, and open-order payloads into the Phase 6 risk-manager inputs. Daily realized P/L is derived as `(equity - last_equity) - unrealized P/L` when every position reports unrealized P/L. If unrealized P/L is missing, the risk manager fails closed.

A constructed proposal is a TSLA limit BUY tied to the Phase 4 quantity, sizing entry, stop, target, and estimated maximum loss.

The approval record contains:

- Symbol, side, quantity, order type, limit price
- Stop-loss and target references
- Maximum estimated loss
- Risk decision ID
- Proposal creation timestamp
- Expiration timestamp
- One-time state: `pending`, `approved`, `expired`, `invalidated`, or `consumed`

Approval starts as `pending` with `humanApproved: false`. It becomes `approved` only when `recordHumanApproval()` is called with `explicitHumanApproval: true`. The pipeline does not create automatic approval.

Any change in symbol, side, quantity, price, or risk decision invalidates the approval. Expiration also invalidates it.

## Submission safety

```
STOCK_PAPER_ORDER_SUBMISSION_ENABLED = false
STOCK_BROKER_EXECUTION_ENABLED = false
```

`submitPaperOrder()` always returns `SUBMISSION_DISABLED`. It does not accept a transport and it does not call the network.

The paper HTTP transport type allows `GET` only. The URL allowlist rejects `POST /v2/orders`. Accidental submission is blocked at configuration, transport, allowlist, and submit-function layers.

Phase 9 remains the first point at which an explicitly approved TSLA paper trade could be considered, and only after later prerequisites.

## Database and audit

The stock store remains `data/tradexa-stocks.db`. Tests used temporary stock databases. The default stock database was not opened, so it is still absent. Forex databases were not initialized or modified.

Persisted stock records:

- Broker account snapshots
- Position snapshots
- Open-order snapshots
- Broker connectivity status
- Order proposals, with duplicate proposal protection
- Human approval records
- Risk decisions
- Broker request metadata, excluding secrets

## Tests

Commands:

```
npx tsc --noEmit
npx vitest run tests/stock-data-foundation.test.ts tests/stock-scanner-news.test.ts tests/stock-analyst-entry.test.ts tests/stock-exit-budget.test.ts tests/stock-timemachine.test.ts tests/stock-risk-manager.test.ts tests/stock-alpaca-paper-broker.test.ts
npm test
```

Results:

- Typecheck passed
- Stock-specific tests: 7 files, 76 tests passed
- Full suite: 131 files, 1078 tests passed

Phase 6 ended at 130 files and 1070 tests. The added file and 8 tests are the Phase 7 fixture suite.

Tests used mocked HTTP transport and deterministic fixtures. They covered paper-host enforcement, live-host rejection, missing and invalid credentials, account/position/order retrieval, stale quotes, timeouts, rate limits, duplicate proposal protection, approval expiration, approval invalidation, risk rejection, disabled submission, and the absence of order-submission network calls.

No real Alpaca order endpoint was used. No historical market data was downloaded.

## Remaining blockers

- Paper credentials and `ALPACA_PAPER_BROKER_ENABLED` are unset in the environment.
- `data/tradexa-stocks.db` still does not exist.
- No live paper account snapshot was retrieved in this phase.
- Stock risk limits remain user-supplied and unset.
- Human approval is implemented but no approval was granted.
- Order submission remains disabled.
- Phase 5 real TSLA history is still `INSUFFICIENT_DATA`.

Phase 8 was not started.

## Safety confirmations

- Forex files and behavior are unchanged by this phase.
- All Forex execution flags remain false, including `ordersEnabled`, `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled`.
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
- Stock execution remains disabled.
- No order endpoint was called.
- No paper or live order was submitted.
- No historical market data was downloaded.
- No Forex database or ledger was modified.
