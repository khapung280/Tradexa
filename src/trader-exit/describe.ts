import { centsHalfUp, divDec, formatMoney, formatRatio, halfUp, mulDec, parseDec } from "./money.js";
import { PLAN_NOTE, type TraderExitPlan } from "./types.js";

export function describeTraderExit(plan: TraderExitPlan): string[] {
  const setup = plan.setup === "orb" ? "opening-range breakout" : plan.setup === "level" ? "close above a level" : plan.setup;
  const weekday = weekdayName(plan.date);
  const bars = plan.interval === "5m" ? "5-minute" : "1-minute";
  const entry = parseDec(plan.entry);
  const risk = parseDec(plan.risk_per_share);
  const pct = halfUp(mulDec(divDec(risk, entry, 8), parseDec(100)), 2);
  let when = "";
  if (plan.entry_time) {
    when = ` at ${plan.entry_time}`;
    if (plan.entry_bar !== null) when += ` (bar ${plan.entry_bar})`;
  }
  const detail = plan.stop_detail ? `: ${plan.stop_detail}` : "";
  return [
    `Exit plan: ${plan.symbol} long, ${weekday} ${plan.date}, ${setup} on ${bars} bars`,
    `  Entry         ${formatMoney(centsHalfUp(plan.entry))}${when}`,
    `  Stop          ${formatMoney(centsHalfUp(plan.stop))}  ${plan.stop_label}${detail}`,
    `  Target        ${formatMoney(centsHalfUp(plan.target))}  ${plan.target_label}`,
    `  Risk a share  ${formatMoney(centsHalfUp(plan.risk_per_share))} (${formatFixedPct(pct)}% of the entry)`,
    `  Reward:risk   ${formatRatio(parseDec(plan.reward_risk))}`,
    `  Flat by       ${plan.flat_by} ET, win or lose: no overnight hold`,
    "Set before the entry. If price hits the stop, you are out; never move it further away.",
    PLAN_NOTE,
  ];
}

function formatFixedPct(value: ReturnType<typeof halfUp>): string {
  const text = formatMoney(value).slice(1);
  return text;
}

function weekdayName(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (match === null) return "";
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][date.getUTCDay()] ?? "";
}
