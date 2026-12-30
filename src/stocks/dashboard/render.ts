import type { StockDashboardSnapshot } from "./snapshot.js";

export function renderStockDashboardHtml(snapshot: StockDashboardSnapshot): string {
  const flags = [
    snapshot.safety.paperMode,
    snapshot.safety.stockExecution,
    snapshot.safety.orderSubmission,
    snapshot.safety.dataFeed,
    ...(snapshot.safety.quoteStale ? ["QUOTE_STALE"] : []),
    ...(snapshot.safety.historicalValidation === "INSUFFICIENT_DATA" ? ["INSUFFICIENT_DATA"] : []),
  ];
  const quoteTitle = snapshot.quote.origin === "fixture"
    ? "Fixture TSLA quote (not live)"
    : snapshot.quote.origin === "real_market_data"
      ? "Real IEX TSLA quote"
      : "TSLA quote";
  return [
    "<section class=\"stocks\">",
    `<p class="flags">${flags.join(" ")}</p>`,
    `<p>Broker origin: ${label(snapshot.labels.broker)}</p>`,
    `<p>Quote origin: ${label(snapshot.labels.quote)}</p>`,
    `<p>Research origin: ${label(snapshot.labels.research)}</p>`,
    `<p>Proposal origin: ${label(snapshot.labels.proposals)}</p>`,
    `<p>Session: ${snapshot.session.state}. ${snapshot.session.note}</p>`,
    `<p>Broker status: ${snapshot.broker.status}</p>`,
    snapshot.broker.account === null
      ? `<p>Paper account: unavailable. ${snapshot.broker.detail}</p>`
      : `<p>Paper account equity ${snapshot.broker.account.equity} cash ${snapshot.broker.account.cash} buying power ${snapshot.broker.account.buyingPower}</p>`,
    `<p>Positions: ${snapshot.broker.positions.length}</p>`,
    `<p>Open paper orders: ${snapshot.broker.orders.length}</p>`,
    `<p>${quoteTitle}: ${snapshot.quote.available ? `${snapshot.quote.lastTradePrice ?? "n/a"} at ${snapshot.quote.timestampUtc ?? "n/a"}` : snapshot.quote.detail}</p>`,
    `<p>Feed: ${snapshot.quote.feed}. Freshness: ${snapshot.quote.freshness}</p>`,
    `<p>Scanner setups: ${snapshot.scanner.length}</p>`,
    `<p>Signals: ${snapshot.signals.map((item) => `${item.setupType} ${item.status}`).join(", ") || "none"}</p>`,
    `<p>Exit plans: ${snapshot.plans.length}. Size proposals: ${snapshot.sizes.length}</p>`,
    `<p>Time Machine: ${snapshot.timeMachine.status}. ${snapshot.timeMachine.detail}</p>`,
    `<p>Risk decisions: ${snapshot.risk.map((item) => item.status).join(", ") || "none"}</p>`,
    `<p>Pending approvals: ${snapshot.approvals.filter((item) => item.state === "pending").length}. Pending approval is not an approved order.</p>`,
    ...snapshot.approvals.map((item) =>
      `<p>Approval ${item.approvalId}: ${item.symbol} ${item.side} qty ${item.quantity} entry ${item.limitPrice} stop ${item.stopLoss} target ${item.takeProfit} max loss ${item.estimatedMaximumLoss} risk ${item.riskDecisionId} proposed ${item.proposalCreatedAtUtc} expires ${item.expiresAtUtc} status ${item.state}</p>`
    ),
    `<p>Execution: ${snapshot.execution.status}. ${snapshot.execution.note}</p>`,
    "<p>No trade is executing. Phase 8 cannot submit orders.</p>",
    "</section>",
  ].join("");
}

function label(origin: string): string {
  if (origin === "real_broker_paper") return "REAL PAPER BROKER";
  if (origin === "real_market_data") return "REAL MARKET DATA";
  if (origin === "historical_research") return "HISTORICAL RESEARCH";
  if (origin === "fixture") return "FIXTURE / TEST";
  if (origin === "simulated_proposal") return "SIMULATED PROPOSAL";
  return "UNAVAILABLE";
}
