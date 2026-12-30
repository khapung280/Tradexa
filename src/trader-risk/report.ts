import { moneyText } from "./money.js";
import type { RiskAssessment } from "./types.js";

export function report(res: RiskAssessment): string {
  const lines: string[] = [];
  for (const warning of res.warnings) lines.push(`WARNING: ${warning}`);
  if (res.warnings.length > 0) lines.push("");
  for (const row of res.results) {
    lines.push(`${row.verdict.padEnd(5)} #${row.index} ${row.side} ${row.symbol} ${row.amount}, ${row.kind}`);
    for (const item of row.info) lines.push(`          ${item}`);
    for (const item of row.reasons) lines.push(`        - ${item}`);
    for (const item of row.warnings) lines.push(`        ~ ${item}`);
  }
  lines.push("");
  lines.push(`${res.pass} passed, ${res.block} blocked at ${res.now_new_york} New York. Cash after the passed orders: ${moneyText(res.cash_after)} (${res.paper ? "paper" : "LIVE"} account).`);
  if (res.block) lines.push("Blocked orders do not go to the broker. Fix the order or your rules, then check again.");
  else lines.push("Every order passed. A PASS is a rules check, not a recommendation or authorization.");
  lines.push("Education and tooling, not financial advice.");
  lines.push("Nothing was placed. Execution remains disabled.");
  return lines.join("\n");
}
