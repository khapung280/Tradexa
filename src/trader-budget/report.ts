import { moneyText, numText, priceText } from "./money.js";
import { SETUP_WORDS, type BracketOrder, type TradeSizing, type WeightOrder, type WeightsResult } from "./types.js";

export function planReport(sizing: TradeSizing, order: BracketOrder | null, notes: readonly string[] = []): string[] {
  const setup = SETUP_WORDS[sizing.setup] ?? (sizing.setup || "setup");
  const lines = [
    `${sizing.symbol} buy, ${setup}, entry ${priceText(sizing.entry_plan)}${sizing.entry_time ? ` at ${sizing.entry_time}` : ""}`,
    `Stop ${priceText(sizing.stop)}${sizing.stop_label ? `: ${sizing.stop_label}` : ""}. Target ${priceText(sizing.target)}${sizing.target_label ? `: ${sizing.target_label}` : ""}.`,
  ];
  for (const note of notes) lines.push(note);
  const source = { plan: "the plan's entry", price: "the latest price, above the plan's entry", limit: "your limit price" }[sizing.entry_from];
  lines.push(
    `Sized at ${priceText(sizing.entry)} (${source}). Risk ${priceText(sizing.risk_per_share)} a share (entry ${priceText(sizing.entry)} minus stop ${priceText(sizing.stop)}). Reward:risk ${sizing.reward_risk.toFixed(2)}.`,
    "",
    "Limits (whole shares; the smallest one wins):",
  );
  for (const limit of sizing.limits) {
    lines.push(`  ${limit.name.padEnd(13)} ${limit.how.padEnd(58)} ${String(limit.shares).padStart(3)} shares${limit.binds ? "  <- binds" : ""}`);
  }
  lines.push("");
  if (order === null) {
    lines.push(`No order: ${sizing.refusal ?? "refused"}`);
    lines.push("Education and tooling, not financial advice.");
    return lines;
  }
  lines.push(
    `Size: ${sizing.qty} shares of ${sizing.symbol} = ${moneyText(sizing.cost)} at ${priceText(sizing.entry)}. Max loss at the stop: ${sizing.qty} x ${priceText(sizing.risk_per_share)} = ${moneyText(sizing.max_loss)}.`,
    `A stop is an order, not a promise: in a fast market it can fill below ${priceText(sizing.stop)}.`,
    "",
    "Proposed bracket order (place_stock_order arguments, nothing has been placed):",
  );
  const how = order.type === "limit" ? `limit ${order.limit_price}` : "market";
  lines.push(`  buy ${order.qty} ${order.symbol}, ${how}, day, take-profit ${order.take_profit_limit_price}, stop-loss ${order.stop_loss_stop_price}`);
  if (sizing.flat_by) {
    lines.push(`Flat by ${sizing.flat_by} New York: anything still open then gets closed (trader-alerts rings, trader-broker flatten).`);
  }
  lines.push("", "Next: trader-risk checks it, then trader-broker asks you yes or no.", "Education and tooling, not financial advice.");
  lines.push("Nothing was placed. This is a proposal only.");
  return lines;
}

export function weightsReport(result: WeightsResult, orders: readonly WeightOrder[], source = ""): string[] {
  const lines: string[] = [];
  if (source !== "") lines.push(`Weights from: ${source}`);
  lines.push(
    `Budget ${moneyText(result.budget)}, cash buffer ${numText(result.cash_buffer_pct)}% = ${moneyText(result.cash_buffer)}, investing ${moneyText(result.investable)}, cap ${numText(result.max_position_pct)}% = ${moneyText(result.cap)} per stock`,
    "",
  );
  const hasPrice = result.positions.some((item) => item.price !== undefined);
  let head = `${"ticker".padEnd(7)} ${"name".padEnd(22)} ${"weight".padStart(8)} ${"dollars".padStart(11)}`;
  if (hasPrice) head += ` ${"price".padStart(10)} ${"shares".padStart(10)}`;
  lines.push(`${head}  note`);
  for (const position of result.positions) {
    let row = `${position.ticker.padEnd(7)} ${(position.name || "").slice(0, 22).padEnd(22)} ${position.weight.toFixed(2).padStart(7)}% ${moneyText(position.dollars).padStart(11)}`;
    if (hasPrice) {
      row += ` ${(position.price !== undefined ? moneyText(position.price) : "").padStart(10)} ${String(position.shares ?? "").padStart(10)}`;
    }
    if (position.capped) row += `  capped at ${numText(result.max_position_pct)}%`;
    lines.push(row);
  }
  lines.push(`${"".padEnd(7)} ${"invested".padEnd(22)} ${"".padStart(8)} ${moneyText(result.invested).padStart(11)}`);
  lines.push(`${"".padEnd(7)} ${"cash buffer".padEnd(22)} ${"".padStart(8)} ${moneyText(result.cash_buffer).padStart(11)}`);
  lines.push(`${"".padEnd(7)} ${"left idle".padEnd(22)} ${"".padStart(8)} ${moneyText(result.idle).padStart(11)}`);
  if (result.idle >= 1) {
    lines.push("");
    lines.push(`Left idle ${moneyText(result.idle)}: ${result.whole_shares ? "whole shares do not divide evenly" : "every stock is at its cap; add stocks or raise max_position_pct"}`);
  }
  for (const dropped of result.dropped) lines.push(`Dropped ${dropped.ticker}: ${dropped.reason}`);
  lines.push("", "Proposed orders (place_stock_order arguments, nothing has been placed):");
  for (const order of orders) {
    const amount = order.notional !== undefined ? `notional "${order.notional}"` : `qty "${order.qty}"`;
    lines.push(`  ${order.side} ${order.symbol} ${amount}, ${order.type}, ${order.time_in_force}`);
  }
  lines.push(
    "",
    "These buys have no stop. trader-risk blocks them while \"require_stop\" is true and applies your day-trade limits to every buy.",
    "Next: trader-risk checks every order, then trader-broker asks you yes or no for each one.",
    "Education and tooling, not financial advice.",
    "Nothing was placed. This is a proposal only.",
  );
  return lines;
}
