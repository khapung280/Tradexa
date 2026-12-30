# PHASE 8 — Stock Dashboard & Telegram Integration

Date: 2026-12-19
Repository: `E:\Tradexa-main`
Branch: `main`
Previous phases: `PHASE_1_STOCK_DATA_FOUNDATION_REPORT.md` through `PHASE_7_ALPACA_PAPER_BROKER_REPORT.md`

Phase 8 adds a separate Stocks monitoring section to the existing Tradexa dashboard and read-only stock commands to the Telegram bot. It is for monitoring, analysis, and human-approval visibility only. It does not submit orders.

Forex trading, execution flags, and Forex command copy remain in place. The dashboard still rejects non-EURUSD symbols on Forex routes.

## Architecture

The existing dashboard remains localhost / approved-Tailscale only. Stock HTTP handlers stay thin and call `readStockDashboardSnapshot()`. That snapshot reuses:

- `StockMarketStore` read methods
- `inspectStoredTslaHistory()`
- `scanTsla()` on already stored candles
- `stockSession()`
- the existing IEX quote provider
- the existing Alpaca paper GET client

Stock routes are dispatched before the Forex EURUSD-only symbol gate, so `/api/stocks/quote?symbol=TSLA` is allowed while `/api/overview?symbol=TSLA` still returns 400.

The default stock database remains lazy. If `data/tradexa-stocks.db` is absent, Phase 8 reports that absence and does not create the file.

The Stocks page loads on demand and has a manual refresh button. It does not add a polling loop. Overview polling is unchanged.

## Dashboard

A Stocks nav item was added beside the existing Forex pages. The Stocks page shows:

- broker connection status
- Alpaca Paper account status, equity, cash, and buying power
- current paper positions
- open paper orders
- latest TSLA quote and timestamp
- IEX feed identifier
- quote freshness
- scanner setup results
- confirmed entry triggers
- Phase 4 exit plans and size proposals
- Phase 5 Time Machine status
- Phase 6 risk decisions
- Phase 7 pending human approvals
- stock execution status

Data origins are labeled as real paper broker, real market data, historical research, fixture/test, simulated proposal, or unavailable. Fixture quotes are titled as fixture data and are not presented as live TSLA data.

Safety indicators:

- `PAPER_MODE`
- `STOCK_EXECUTION_DISABLED`
- `NO_ORDER_SUBMISSION`
- `IEX_DATA_FEED`
- `QUOTE_STALE` when the quote is stale
- `INSUFFICIENT_DATA` when historical validation is insufficient

Stale or unverified stock readings do not use a green success indicator. The page states that no trade is executing.

Pending approvals show symbol, side, quantity, entry, stop-loss, target, estimated maximum loss, risk decision, proposal timestamp, expiration timestamp, and approval status. A pending approval is displayed as pending, not as an approved order. There is no submit control.

## Stock API routes

Read-only GET routes:

- `/api/stocks/status`
- `/api/stocks/account`
- `/api/stocks/positions`
- `/api/stocks/orders`
- `/api/stocks/quote`
- `/api/stocks/scanner`
- `/api/stocks/signals`
- `/api/stocks/risk`
- `/api/stocks/approvals`
- `/api/stocks/timemachine`

POST returns 405. Unknown stock routes return 404. Unsupported symbols return 400. Responses omit Alpaca keys and the paper account id. Broker requests stay server-side.

When paper or market-data credentials are missing, the routes return `PAPER_BROKER_NOT_CONFIGURED` or `stock_data_disabled` and do not invent account or quote values.

## Telegram

Read-only private-chat commands:

- `/stocks`
- `/tsla`
- `/stockscan`
- `/stocksignal`
- `/stockrisk`
- `/stockaccount`
- `/stockpositions`
- `/stockstatus`

Non-private chats receive an unauthorized reply. No order-submission command was added. Existing Forex `/help` and `/start` lines remain.

## Route-response evidence

The localhost dashboard was opened in a browser on Saturday 2026-12-19. The Stocks page showed `PAPER_MODE`, `STOCK_EXECUTION_DISABLED`, `NO_ORDER_SUBMISSION`, `IEX_DATA_FEED`, and `INSUFFICIENT_DATA`. Broker status was `PAPER_BROKER_NOT_CONFIGURED`. Session was closed for the weekend. The page stated that no trade is executing and that pending approval is not an approved order. Manual refresh reloaded the same snapshot. The Forex Overview and Markets pages still loaded, with EURUSD and orders off.

Route evidence below is from the local handlers with the default stock database absent and Alpaca unset.

`GET /api/stocks/status` → 200

```json
{
  "safety": {
    "paperMode": "PAPER_MODE",
    "stockExecution": "STOCK_EXECUTION_DISABLED",
    "orderSubmission": "NO_ORDER_SUBMISSION",
    "dataFeed": "IEX_DATA_FEED",
    "quoteStale": false,
    "historicalValidation": "INSUFFICIENT_DATA",
    "ordersEnabled": false,
    "orderAuthorized": false,
    "executionAvailable": false,
    "stockExecutionEnabled": false,
    "submissionEnabled": false
  },
  "databasePresent": false,
  "session": {
    "state": "closed",
    "note": "Weekend. US equity regular session is closed."
  },
  "brokerStatus": "PAPER_BROKER_NOT_CONFIGURED",
  "quoteFreshness": "unknown",
  "timeMachine": "INSUFFICIENT_DATA",
  "execution": {
    "status": "STOCK_EXECUTION_DISABLED",
    "note": "Stock execution is disabled. Pending approval is not an approved order. No trade is executing."
  }
}
```

`GET /api/stocks/account` → 200, `account: null`, `status: "PAPER_BROKER_NOT_CONFIGURED"`

`GET /api/stocks/quote` → 200, quote unavailable, `feed: "iex"`, detail `stock_data_disabled`, session closed

`GET /api/stocks/timemachine` → 200, `INSUFFICIENT_DATA`, 0 daily candles, 0 five-minute candles

`GET /api/stocks/approvals` → 200, empty list, note: pending approval is not an approved order

`POST /api/stocks/status` → 405, `read_only`, no order sent

`GET /api/overview` → 200, EURUSD, `ordersEnabled: false`

Telegram `/stockstatus` in a private chat reported database absent, paper broker not configured, IEX, session closed, and `STOCK_EXECUTION_DISABLED`. A group chat received the private-chat-only rejection.

## Tests

`tests/stock-dashboard-telegram.test.ts` covers:

- every new stock API route
- dashboard data rendering
- missing stock database
- missing Alpaca credentials
- broker unavailable
- stale quote
- market closed
- missing historical data
- fixture versus real-data labeling
- Telegram command responses
- unauthorized Telegram requests
- pending approval visibility
- no order-submission functionality
- Forex dashboard and Telegram regression

Tests used mocked providers and deterministic fixtures. They did not call Alpaca.

## Verification

- `npx tsc --noEmit` — passed
- All stock tests — 8 files, 88 tests passed
- Full suite — 132 files, 1090 tests passed

## Remaining blockers before the first paper trade

- `data/tradexa-stocks.db` still does not exist.
- Phase 5 real TSLA history is still `INSUFFICIENT_DATA`.
- Alpaca paper-broker and market-data flags and credentials are unset.
- No live paper account snapshot or live IEX TSLA quote was retrieved in this phase.
- Stock risk limits remain user-supplied and unset.
- No human approval has been granted.
- Order submission remains disabled.
- The US equity market is closed on this Saturday session.
- Phase 8 can inspect pending proposals only. It cannot approve-and-send or submit an order.

Phase 9 was not started.

## Safety confirmations

- Forex trading files and Forex execution behavior were not changed by this phase. Dashboard and Telegram files received additive Stocks monitoring only.
- Forex execution flags remain false, including `ordersEnabled`, `orderAuthorized`, `executionAvailable`, `manualDemoExecutionEnabled`, and `liveTradingEnabled`.
- `PRACTICE_ORDER_NETWORK_ENABLED` remains false.
- Stock execution remains disabled. `STOCK_PAPER_ORDER_SUBMISSION_ENABLED` and `STOCK_BROKER_EXECUTION_ENABLED` remain false.
- Alpaca integration remains GET-only. `POST /v2/orders` is not allowlisted.
- No order endpoint was called.
- No paper or live order was submitted.
- No historical market data was downloaded.
- The default stock database was not created.
- No public dashboard exposure was introduced. Bind remains localhost and the approved Tailscale address only.
- The verification dashboard was stopped after the browser check.
