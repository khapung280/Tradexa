import { TraderBudgetError } from "./errors.js";
import { requireBudget, requireMaxLoss } from "./config.js";
import { asNumber, EPS, moneyText, numText, priceText, pythonRound, roundCent, sharesFor } from "./money.js";
import { SETUP_WORDS, type BracketOrder, type BudgetConfig, type BudgetLimit, type TradeSizing } from "./types.js";

export function sizeTrade(input: {
  readonly plan: unknown;
  readonly cfg: BudgetConfig;
  readonly budget?: number | null;
  readonly limit?: number | null;
  readonly price?: number | null;
  readonly cash?: number | null;
  readonly today?: string | null;
}): TradeSizing {
  const plan = input.plan;
  if (plan === null || typeof plan !== "object" || Array.isArray(plan)) {
    throw new TraderBudgetError("the plan is not a JSON object");
  }
  const raw = plan as Record<string, unknown>;
  const symbol = String(raw.symbol ?? "").trim().toUpperCase();
  if (symbol === "") throw new TraderBudgetError("the plan has no symbol (run trader-exit)");
  const side = String(raw.side ?? "buy").trim().toLowerCase();
  if (side !== "buy") {
    throw new TraderBudgetError(`this pack sizes long (buy) day trades only; the plan says ${JSON.stringify(raw.side)}`);
  }
  if (input.today && raw.date && String(raw.date) !== input.today) {
    throw new TraderBudgetError(
      `the plan is for ${String(raw.date)} and today is ${input.today} in New York: make a new plan with trader-exit`,
    );
  }
  const entryPlan = asNumber(raw.entry);
  const stopRaw = asNumber(raw.stop);
  const targetRaw = asNumber(raw.target);
  for (const [name, value] of [["entry", entryPlan], ["stop", stopRaw], ["target", targetRaw]] as const) {
    if (value === null || !(value > 0)) {
      throw new TraderBudgetError(
        `the plan needs a positive ${name} (run trader-exit); a bracket order needs entry, stop and target`,
      );
    }
  }
  const blocked = new Set((input.cfg.blocked ?? []).map((item) => String(item).toUpperCase()));
  if (blocked.has(symbol)) throw new TraderBudgetError(`${symbol} is on your blocked list`);

  const budget = requireBudget(input.cfg, input.budget ?? null);
  const maxLoss = requireMaxLoss(input.cfg);
  const bufPct = asNumber(input.cfg.cash_buffer_pct) ?? 0;
  if (!(bufPct >= 0 && bufPct < 100)) throw new TraderBudgetError("cash_buffer_pct must be between 0 and 100");

  let ref: number;
  let refFrom: TradeSizing["entry_from"];
  if (input.limit !== undefined && input.limit !== null) {
    ref = roundCent(input.limit);
    refFrom = "limit";
  } else if (input.price !== undefined && input.price !== null && roundCent(input.price) > roundCent(entryPlan!)) {
    ref = roundCent(input.price);
    refFrom = "price";
  } else {
    ref = roundCent(entryPlan!);
    refFrom = "plan";
  }
  const stop = roundCent(stopRaw!);
  const target = roundCent(targetRaw!);
  if (stop >= ref) {
    throw new TraderBudgetError(`the stop ${priceText(stop)} is not below the entry ${priceText(ref)}; a long trade needs its stop underneath`);
  }
  if (target <= ref) {
    throw new TraderBudgetError(
      `the target ${priceText(target)} is not above the entry ${priceText(ref)}: the move has already happened. Skip it or make a new plan with trader-exit`,
    );
  }
  const riskCents = Math.trunc(pythonRound((ref - stop) * 100, 0));
  const rewardCents = Math.trunc(pythonRound((target - ref) * 100, 0));
  const risk = riskCents / 100;

  const cashBuffer = pythonRound(budget * bufPct / 100, 2);
  let available = budget - cashBuffer;
  let cashNote = `budget ${moneyText(budget)} minus the ${moneyText(cashBuffer)} cash buffer`;
  if (input.cash !== undefined && input.cash !== null && input.cash - cashBuffer < available - 0.005) {
    available = input.cash - cashBuffer;
    cashNote = `cash ${moneyText(input.cash)} in trader/portfolio.json minus the ${moneyText(cashBuffer)} buffer`;
  }
  available = Math.max(pythonRound(available, 2), 0);

  const limits: BudgetLimit[] = [];
  limits.push({
    name: "max loss",
    usd: maxLoss,
    per: risk,
    shares: sharesFor(maxLoss, risk),
    how: `${moneyText(maxLoss)} max loss / ${priceText(risk)} risk a share`,
    binds: false,
  });
  const capPct = asNumber(input.cfg.max_position_pct);
  if (capPct) {
    const cap = pythonRound(budget * capPct / 100, 2);
    limits.push({
      name: "position cap",
      usd: cap,
      per: ref,
      shares: sharesFor(cap, ref),
      how: `${numText(capPct)}% of ${moneyText(budget)} = ${moneyText(cap)} / ${priceText(ref)}`,
      binds: false,
    });
  }
  const maxOrder = asNumber(input.cfg.max_order_usd);
  if (maxOrder) {
    limits.push({
      name: "max order",
      usd: maxOrder,
      per: ref,
      shares: sharesFor(maxOrder, ref),
      how: `${moneyText(maxOrder)} / ${priceText(ref)}`,
      binds: false,
    });
  }
  limits.push({
    name: "cash",
    usd: available,
    per: ref,
    shares: sharesFor(available, ref),
    how: `${cashNote} = ${moneyText(available)} / ${priceText(ref)}`,
    binds: false,
  });

  const qty = Math.max(0, Math.min(...limits.map((item) => item.shares)));
  const bound = limits.filter((item) => item.shares === qty).map((item) => item.name);
  for (const limit of limits) limit.binds = limit.name === bound[0];
  const cost = pythonRound(qty * ref, 2);
  const loss = pythonRound(qty * riskCents / 100, 2);
  let refusal: string | null = null;
  if (qty === 0) {
    if (bound[0] === "max loss") {
      refusal = `one share risks ${moneyText(risk)} (entry ${priceText(ref)} minus stop ${priceText(stop)}), more than your ${moneyText(maxLoss)} max loss per trade. No order. Skip this trade, or plan a closer stop with trader-exit.`;
    } else {
      const winner = limits.find((item) => item.name === bound[0]);
      refusal = `one share of ${symbol} costs ${moneyText(ref)}, more than your ${bound[0]} limit (${winner?.how ?? ""}). No order.`;
    }
  } else if (asNumber(input.cfg.min_reward_risk) && rewardCents < (asNumber(input.cfg.min_reward_risk) ?? 0) * riskCents - EPS) {
    refusal = `reward:risk ${(rewardCents / riskCents).toFixed(2)} (target ${priceText(target)}, entry ${priceText(ref)}, stop ${priceText(stop)}) is under your minimum ${numText(asNumber(input.cfg.min_reward_risk) ?? 0)}, so trader-risk would block it. No order. Skip it, or make a new plan with trader-exit.`;
  } else if (cost < (asNumber(input.cfg.min_order_usd) ?? 0) - 0.005) {
    refusal = `${qty} share${qty === 1 ? "" : "s"} of ${symbol} is ${moneyText(cost)}, under your ${moneyText(asNumber(input.cfg.min_order_usd) ?? 0)} minimum order. No order.`;
  }

  return {
    symbol,
    side: "buy",
    setup: String(raw.setup ?? ""),
    date: raw.date === undefined || raw.date === null ? null : String(raw.date),
    entry_time: String(raw.entry_time ?? ""),
    entry_plan: roundCent(entryPlan!),
    entry: ref,
    entry_from: refFrom,
    stop,
    target,
    risk_per_share: risk,
    reward_risk: pythonRound(rewardCents / riskCents, 2),
    stop_label: String(raw.stop_label ?? ""),
    target_label: String(raw.target_label ?? ""),
    budget,
    cash_buffer_pct: bufPct,
    cash_buffer: cashBuffer,
    cash_available: available,
    max_loss_per_trade_usd: maxLoss,
    limits,
    qty,
    bound_by: bound[0] ?? "cash",
    cost,
    max_loss: loss,
    flat_by: typeof raw.flat_by === "string" ? raw.flat_by : input.cfg.flat_by,
    order_type: input.limit !== undefined && input.limit !== null ? "limit" : "market",
    refusal,
  };
}

export function bracketOrder(sizing: TradeSizing): BracketOrder | null {
  if (sizing.refusal !== null || sizing.qty <= 0) return null;
  const setup = SETUP_WORDS[sizing.setup] ?? (sizing.setup || "day trade");
  const boundWords = {
    "max loss": `${moneyText(sizing.max_loss_per_trade_usd ?? 0)} max loss per trade`,
    "position cap": "position cap",
    "max order": "max order",
    cash: "cash after the buffer",
  }[sizing.bound_by] ?? sizing.bound_by;
  const order: BracketOrder = {
    symbol: sizing.symbol,
    side: "buy",
    qty: String(Math.trunc(sizing.qty)),
    type: sizing.order_type,
    time_in_force: "day",
    order_class: "bracket",
    take_profit_limit_price: priceText(sizing.target),
    stop_loss_stop_price: priceText(sizing.stop),
    why: `${setup} on ${sizing.symbol}: ${sizing.qty} shares, bound by your ${boundWords} (${sizing.qty} x ${priceText(sizing.risk_per_share)} = ${moneyText(sizing.max_loss)} at the stop)`,
    plan: {
      entry: sizing.entry,
      stop: sizing.stop,
      target: sizing.target,
      risk_per_share: sizing.risk_per_share,
      max_loss: sizing.max_loss,
      setup: sizing.setup,
      entry_time: sizing.entry_time,
      flat_by: sizing.flat_by,
    },
  };
  if (sizing.order_type === "limit") order.limit_price = priceText(sizing.entry);
  return order;
}
