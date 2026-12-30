import type { CommandContext, Context } from "grammy";
import { readStockDashboardSnapshot, type StockDashboardDeps, type StockDashboardSnapshot } from "../stocks/dashboard/snapshot.js";

export const STOCK_TELEGRAM_COMMANDS = [
  "stocks",
  "tsla",
  "stockscan",
  "stocksignal",
  "stockrisk",
  "stockaccount",
  "stockpositions",
  "stockstatus",
] as const;

export type StockTelegramCommand = (typeof STOCK_TELEGRAM_COMMANDS)[number];

export function stockTelegramAuthorized(chatType: string | undefined): boolean {
  return chatType === "private";
}

export function renderStockTelegramReply(input: {
  readonly chatType: string | undefined;
  readonly command: StockTelegramCommand;
  readonly snapshot: StockDashboardSnapshot;
}): string {
  if (!stockTelegramAuthorized(input.chatType)) {
    return "Stock monitoring commands are available in a private chat only. No order was sent.";
  }
  const snapshot = input.snapshot;
  const header = [
    "PAPER_MODE",
    "STOCK_EXECUTION_DISABLED",
    "NO_ORDER_SUBMISSION",
    "IEX_DATA_FEED",
    ...(snapshot.safety.quoteStale ? ["QUOTE_STALE"] : []),
    ...(snapshot.safety.historicalValidation === "INSUFFICIENT_DATA" ? ["INSUFFICIENT_DATA"] : []),
  ].join(" ");
  if (input.command === "stocks") {
    return [
      header,
      "Stock system overview. Monitoring only.",
      `Session: ${snapshot.session.state}. ${snapshot.session.note}`,
      `Broker: ${snapshot.broker.status} (${originLabel(snapshot.labels.broker)})`,
      `Quote: ${quoteLine(snapshot)}`,
      `Scanner setups: ${snapshot.scanner.length}`,
      `Signals: ${snapshot.signals.length}`,
      `Time Machine: ${snapshot.timeMachine.status}`,
      `Pending approvals: ${snapshot.approvals.filter((item) => item.state === "pending").length}. Pending approval is not an approved order.`,
      snapshot.execution.note,
    ].join("\n");
  }
  if (input.command === "tsla") {
    return [header, quoteLine(snapshot), `Timestamp: ${snapshot.quote.timestampUtc ?? "unavailable"}`, `Freshness: ${snapshot.quote.freshness}`, `Session: ${snapshot.session.state}`].join("\n");
  }
  if (input.command === "stockscan") {
    const rows = snapshot.scanner.length === 0
      ? "No stored scanner setups."
      : snapshot.scanner.map((item) => `${item.setupType} ${item.lifecycle} ${item.candleTimestampUtc} (${originLabel(item.origin)})`).join("\n");
    return [header, "Latest scanner results. A scanner match is not a trade.", rows].join("\n");
  }
  if (input.command === "stocksignal") {
    const rows = snapshot.signals.length === 0
      ? "No stored confirmed triggers."
      : snapshot.signals.map((item) => `${item.setupType} ${item.status} trigger ${item.triggerPrice ?? "n/a"} (${originLabel(item.origin)})`).join("\n");
    return [header, "Latest confirmed triggers. A signal is not an order.", rows].join("\n");
  }
  if (input.command === "stockrisk") {
    const latest = snapshot.risk[snapshot.risk.length - 1];
    return [
      header,
      latest === undefined ? "No stored stock risk decision." : `Latest risk decision: ${latest.status}. Reasons: ${latest.reasonCodes.join(", ") || "none"}.`,
      "APPROVED is not order authorization.",
    ].join("\n");
  }
  if (input.command === "stockaccount") {
    if (snapshot.broker.account === null) {
      return [header, `Paper account unavailable: ${snapshot.broker.status}. ${snapshot.broker.detail}`].join("\n");
    }
    return [
      header,
      `Alpaca Paper account (${originLabel(snapshot.labels.broker)})`,
      `Status: ${snapshot.broker.account.status}`,
      `Equity: ${snapshot.broker.account.equity}`,
      `Cash: ${snapshot.broker.account.cash}`,
      `Buying power: ${snapshot.broker.account.buyingPower}`,
    ].join("\n");
  }
  if (input.command === "stockpositions") {
    const rows = snapshot.broker.positions.length === 0
      ? "No paper positions."
      : snapshot.broker.positions.map((item) => `${item.symbol} shares ${item.shares} value ${item.marketValue}`).join("\n");
    return [header, "Current paper positions.", rows].join("\n");
  }
  return [
    header,
    `Database present: ${snapshot.databasePresent ? "yes" : "no"}`,
    `Broker: ${snapshot.broker.status}`,
    `Quote freshness: ${snapshot.quote.freshness}`,
    `Feed: IEX`,
    `Session: ${snapshot.session.state}`,
    `Execution: ${snapshot.execution.status}`,
    snapshot.execution.note,
  ].join("\n");
}

export async function handleStockTelegramCommand(
  ctx: CommandContext<Context>,
  command: StockTelegramCommand,
  deps: Omit<StockDashboardDeps, "nowMs"> = {},
): Promise<void> {
  const snapshot = await readStockDashboardSnapshot({
    nowMs: Date.now(),
    allowNetwork: deps.allowNetwork === true,
    ...(deps.env !== undefined ? { env: deps.env } : {}),
    ...(deps.dbPath !== undefined ? { dbPath: deps.dbPath } : {}),
    ...(deps.marketData !== undefined ? { marketData: deps.marketData } : {}),
    ...(deps.broker !== undefined ? { broker: deps.broker } : {}),
  });
  await ctx.reply(renderStockTelegramReply({
    chatType: ctx.chat?.type,
    command,
    snapshot,
  }));
}

function quoteLine(snapshot: StockDashboardSnapshot): string {
  if (!snapshot.quote.available) {
    return `TSLA quote unavailable. ${snapshot.quote.detail}`;
  }
  const origin = snapshot.quote.origin === "fixture" ? "FIXTURE / TEST — not live TSLA data" : originLabel(snapshot.quote.origin);
  return `TSLA ${origin}: last ${snapshot.quote.lastTradePrice ?? "n/a"} bid ${snapshot.quote.bid ?? "n/a"} ask ${snapshot.quote.ask ?? "n/a"}`;
}

function originLabel(origin: string): string {
  if (origin === "real_broker_paper") return "REAL PAPER BROKER";
  if (origin === "real_market_data") return "REAL MARKET DATA";
  if (origin === "historical_research") return "HISTORICAL RESEARCH";
  if (origin === "fixture") return "FIXTURE / TEST";
  if (origin === "simulated_proposal") return "SIMULATED PROPOSAL";
  return "UNAVAILABLE";
}
