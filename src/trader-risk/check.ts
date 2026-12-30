import { newYorkStamp } from "../trader-entry/time.js";
import { buildAccount } from "./account.js";
import { dayTrades, placedToday, recIsEntry } from "./broker.js";
import { windowCheck } from "./calendar.js";
import { RISK_DEFAULTS } from "./config.js";
import { TraderRiskError } from "./errors.js";
import { fingerprint } from "./fingerprint.js";
import { asNumber, centPrice, moneyText, numText, pctText, priceText, pythonRound } from "./money.js";
import {
  CENT,
  FRESH_MINUTES,
  PRICE_FIELDS,
  type RiskAssessment,
  type RiskConfig,
  type RiskOrder,
  type RiskResult,
} from "./types.js";

const TYPES = new Set(["market", "limit", "stop", "stop_limit", "trailing_stop"]);
const TIFS = new Set(["day", "gtc", "opg", "cls", "ioc", "fok"]);
const OCC = /^[A-Z]{1,6}\d{6}[CP]\d{8}$/;
const TICKER = /^[A-Z]{1,5}([.\-][A-Z]{1,2})?$/;
const REF_WORDS: Record<string, string> = {
  plan: "the plan's entry",
  price: "the latest price",
  limit: "the limit price",
  "stop price": "the stop price",
  "stale price": "an old price",
};

export type CheckInput = {
  readonly orders: RiskOrder[];
  readonly cfg: Partial<RiskConfig> | RiskConfig;
  readonly portfolio?: unknown;
  readonly prices?: Record<string, number> | null;
  readonly state?: unknown;
  readonly today?: string | null;
  readonly nowMs: number;
  readonly priceTimes?: Record<string, number | null> | null;
};

export function check(input: CheckInput): RiskAssessment {
  const cfg: RiskConfig = { ...RISK_DEFAULTS, blocked: [...RISK_DEFAULTS.blocked], ...input.cfg };
  if (asNumber(cfg.max_loss_per_trade_usd) === null) {
    throw new TraderRiskError("no max loss per trade: set \"max_loss_per_trade_usd\" in trader/config.json");
  }
  if (input.state === null || input.state === undefined) {
    throw new TraderRiskError("no broker state: missing activity must not be treated as zero risk");
  }
  const prices: Record<string, number> = {};
  for (const [symbol, value] of Object.entries(input.prices ?? {})) {
    const price = asNumber(value);
    if (price !== null && price > 0) prices[symbol.toUpperCase()] = price;
  }
  const stamp = newYorkStamp(input.nowMs);
  if (stamp === null) throw new TraderRiskError("Could not read the New York clock.");
  const today = input.today ?? stamp.dateKey;
  const built = buildAccount(cfg, input.portfolio ?? null, prices);
  const acct = built.account;
  const topWarn = [...built.warnings];
  const blocked = new Set((cfg.blocked ?? []).map((item) => String(item).toUpperCase()));
  const doneToday = placedToday(input.state, today);
  const countToday = doneToday.length;
  const entriesToday = doneToday.filter((rec) => recIsEntry(rec));
  let lossToday = 0;
  for (const rec of entriesToday) {
    const maxLoss = asNumber(rec.max_loss);
    if (maxLoss === null) {
      topWarn.push(`an entry placed today (${String(rec.side)} ${String(rec.symbol)}) has no max loss in the log; not counted in the daily loss`);
    } else {
      lossToday += maxLoss;
    }
  }
  const placedKeys = new Set(doneToday.map((rec) => `${String(rec.symbol ?? "").toUpperCase()}|${String(rec.side ?? "")}`));
  const window = windowCheck(input.nowMs, cfg);
  const pdt = cfg.pdt_guard ? dayTrades(input.state, today) : { count: 0, list: [] as string[] };
  const seen = new Set<string>();
  const results: RiskResult[] = [];
  let batchEntries = 0;
  let batchLoss = 0;
  if (!cfg.paper) topWarn.push("LIVE account (\"paper\": false): these orders use real money");
  topWarn.push(...window.warnings);

  const fresh = (sym: string): number | null => {
    const price = prices[sym];
    if (price === undefined) return null;
    if (input.priceTimes === null || input.priceTimes === undefined) return price;
    const timeMs = input.priceTimes[sym];
    if (timeMs === null || timeMs === undefined) return null;
    const age = (input.nowMs - timeMs) / 1000;
    return age >= -60 && age <= FRESH_MINUTES * 60 ? price : null;
  };

  input.orders.forEach((order, offset) => {
    const index = offset + 1;
    const reasons: string[] = [];
    const warns: string[] = [];
    const info: string[] = [];
    const later: string[] = [];
    const sym = String(order.symbol ?? "").trim().toUpperCase();
    const side = String(order.side ?? "").trim().toLowerCase();
    const typ = String(order.type ?? "market").trim().toLowerCase();
    const tif = String(order.time_in_force ?? "day").trim().toLowerCase();
    const qty = order.qty;
    const notional = order.notional;
    const plan = order.plan !== null && typeof order.plan === "object" && !Array.isArray(order.plan)
      ? order.plan as Record<string, unknown>
      : {};
    const oc = String(order.order_class ?? "").trim().toLowerCase();
    const legs = order.take_profit_limit_price !== undefined && order.take_profit_limit_price !== null
      || order.stop_loss_stop_price !== undefined && order.stop_loss_stop_price !== null;
    const bracket = oc === "bracket" || (!oc && legs);
    let value: number | null = null;

    if (!sym) reasons.push("format: no symbol");
    if (side !== "buy" && side !== "sell") reasons.push(`format: side must be buy or sell, got ${JSON.stringify(order.side)}`);
    if ((qty === undefined || qty === null) === (notional === undefined || notional === null)) {
      reasons.push("format: give exactly one of qty or notional");
    }
    for (const key of PRICE_FIELDS) {
      if (order[key] !== undefined && order[key] !== null) {
        const parsed = asNumber(order[key]);
        if (parsed === null || parsed <= 0) reasons.push(`format: ${key} must be a positive number, got ${JSON.stringify(order[key])}`);
        else if (typeof order[key] !== "string") warns.push(`send ${key} as a string ("${String(order[key])}"), the way place_stock_order types it`);
      }
    }
    if (!TYPES.has(typ)) reasons.push(`format: unknown order type ${JSON.stringify(typ)}`);
    if (!TIFS.has(tif)) reasons.push(`format: unknown time_in_force ${JSON.stringify(tif)}`);
    if (notional !== undefined && notional !== null && (typ !== "market" || tif !== "day")) {
      reasons.push("format: a notional (dollar) order must be a market order with time_in_force day");
    }
    if ((typ === "limit" || typ === "stop_limit") && (order.limit_price === undefined || order.limit_price === null)) {
      reasons.push(`format: a ${typ} order needs a limit_price`);
    }
    if ((typ === "stop" || typ === "stop_limit") && (order.stop_price === undefined || order.stop_price === null)) {
      reasons.push(`format: a ${typ} order needs a stop_price`);
    }
    if (order.extended_hours && !(typ === "limit" && (tif === "day" || tif === "gtc"))) {
      reasons.push("format: extended hours needs a limit order with time_in_force day or gtc");
    }
    if (order.stop_loss_limit_price !== undefined && order.stop_loss_limit_price !== null
      && (order.stop_loss_stop_price === undefined || order.stop_loss_stop_price === null)) {
      reasons.push("format: stop_loss_limit_price needs a stop_loss_stop_price");
    }
    if (bracket) {
      if (notional !== undefined && notional !== null) {
        reasons.push("format: a bracket order needs a whole-share qty, not a notional amount");
      } else {
        const shares = asNumber(qty);
        if (shares !== null && Math.abs(shares - pythonRound(shares, 0)) > 1e-9) {
          reasons.push(`format: a bracket order takes whole shares only, got qty ${JSON.stringify(qty)}`);
        }
      }
      if (tif !== "day" && tif !== "gtc") reasons.push(`format: a bracket order needs time_in_force day or gtc, got ${JSON.stringify(tif)}`);
      if ((order.take_profit_limit_price === undefined || order.take_profit_limit_price === null)
        || (order.stop_loss_stop_price === undefined || order.stop_loss_stop_price === null)) {
        reasons.push("format: a bracket order needs both take_profit_limit_price and stop_loss_stop_price");
      }
    } else if (oc || order.advanced_instructions) {
      warns.push(`advanced order (${oc || "advanced_instructions"}): check every leg before you say yes`);
    }

    if (sym && OCC.test(sym.replace(/ /g, ""))) {
      if (!cfg.allow_options) reasons.push(`asset: ${sym} is an option contract; options are off ("allow_options": false)`);
      else warns.push("option order: options can lose 100% of what you pay");
    } else if (sym && (sym.includes("/") || !TICKER.test(sym))) {
      reasons.push(`asset: ${sym} does not look like a US stock or ETF ticker; this pack trades stocks and ETFs only`);
    }

    const planEntry = asNumber(plan.entry);
    const live = fresh(sym);
    let ref: number | null = null;
    let refFrom: string | null = null;
    if (typ === "limit" || typ === "stop_limit") {
      ref = asNumber(order.limit_price);
      refFrom = "limit";
    } else if (typ === "stop") {
      ref = asNumber(order.stop_price);
      refFrom = "stop price";
    }
    if (ref === null) {
      const cands: Array<{ price: number; from: string }> = [];
      if (planEntry) cands.push({ price: planEntry, from: "plan" });
      if (live) cands.push({ price: live, from: "price" });
      if (cands.length > 0) {
        const best = cands.reduce((left, right) => (right.price > left.price ? right : left));
        ref = centPrice(best.price);
        refFrom = best.from;
        if (live && refFrom === "price" && planEntry && live > planEntry + CENT) {
          info.push(`${sym} last ${priceText(ref)} is above the plan's entry ${priceText(planEntry)}: the risk is measured from ${priceText(ref)}`);
        }
      } else if (prices[sym] !== undefined) {
        ref = prices[sym] ?? null;
        refFrom = "stale price";
      }
    }
    if (planEntry && live === null && prices[sym] !== undefined && input.priceTimes !== null && input.priceTimes !== undefined && typ === "market") {
      warns.push(`the ${sym} price in trader/prices.json is older than ${FRESH_MINUTES} minutes: not used`);
    }
    const q = asNumber(qty);
    if (notional !== undefined && notional !== null && asNumber(notional)) value = asNumber(notional);
    else if (q && ref) value = q * ref;

    const held = acct.shares[sym] ?? 0;
    const heldValue = acct.values[sym] ?? 0;
    let exiting = false;
    if (side === "sell" && held > 1e-9) {
      if (q !== null) exiting = q <= held + 1e-9;
      else if (value !== null) exiting = value <= heldValue + CENT;
    } else if (side === "buy" && held < -1e-9 && q !== null) {
      exiting = q <= -held + 1e-9;
    }
    const kind: "entry" | "exit" = exiting ? "exit" : "entry";
    if (kind === "entry" && value === null && q) {
      later.push(`price: no price for ${sym} to size a ${String(qty)}-share order; add it to trader/prices.json (trader-alerts: alerts.py quote ${sym} --write)`);
    }

    if (blocked.has(sym)) later.push(`blocked: ${sym} is on your blocked list`);
    if (value !== null) {
      if (value < Number(cfg.min_order_usd || 0) - CENT) {
        later.push(`size: ${moneyText(value)} is under your ${moneyText(cfg.min_order_usd)} minimum order`);
      }
      if (cfg.max_order_usd && value > Number(cfg.max_order_usd) + CENT) {
        later.push(`size: ${moneyText(value)} is over your ${moneyText(cfg.max_order_usd)} max order`);
      }
    }

    const cash = acct.cash;
    const total = cash + Object.values(acct.values).reduce((sum, item) => sum + item, 0);
    const bufferUsd = total * Number(cfg.cash_buffer_pct || 0) / 100;
    if (value !== null && side === "buy" && kind === "entry") {
      const afterCash = cash - value;
      if (afterCash < -CENT && !cfg.allow_margin) {
        later.push(`cash: needs ${moneyText(value)} but only ${moneyText(cash)} cash; that would be margin (borrowed money)`);
      } else if (afterCash < bufferUsd - CENT) {
        later.push(`cash: leaves ${moneyText(Math.max(afterCash, 0))} cash, under your ${pctText(cfg.cash_buffer_pct)}% buffer of ${moneyText(bufferUsd)}`);
      }
      const posAfter = heldValue + value;
      const limit = total * Number(cfg.max_position_pct || 100) / 100;
      if (total > 0 && posAfter > limit + CENT) {
        later.push(`position: ${sym} would be ${moneyText(posAfter)}, ${(100 * posAfter / total).toFixed(1)}% of the ${moneyText(total)} account, over your ${pctText(cfg.max_position_pct)}% cap`);
      }
    }
    if (side === "sell" && sym && kind === "entry") {
      let over = false;
      if (q !== null) over = q > held + 1e-9;
      else if (value !== null) over = value > heldValue + CENT;
      else over = held <= 0;
      if (over && !cfg.allow_short) {
        reasons.push(`short: selling more ${sym} than you hold (${numText(held)} shares); short selling is off. If you bought it, record the fill first (ticket.py fill)`);
      }
    }

    let maxLoss: number | null = null;
    let riskPs: number | null = null;
    let rr: number | null = null;
    let stop: number | null = null;
    let target: number | null = null;
    if (kind === "entry" && (side === "buy" || side === "sell")) {
      const long = side === "buy";
      const legStop = asNumber(order.stop_loss_stop_price);
      const planStop = asNumber(plan.stop);
      stop = legStop || planStop;
      target = asNumber(order.take_profit_limit_price) || asNumber(plan.target);
      if (legStop && planStop && Math.abs(legStop - planStop) > CENT) {
        warns.push(`the bracket stop ${priceText(legStop)} differs from the plan's stop ${priceText(planStop)}: the bracket's is the one the broker uses`);
      }
      if (stop && !legStop) {
        warns.push(`the stop ${priceText(stop)} is in the plan only, not at the broker: set a stop alert (trader-alerts: alerts.py add --from-plan)`);
      }
      if (!stop) {
        if (cfg.require_stop) {
          later.push("stop: no stop. Every entry needs one (\"require_stop\": true): a bracket stop_loss_stop_price, from trader-exit and trader-budget");
        } else {
          warns.push("no stop: the max loss is not capped, so it is not counted in the daily loss");
        }
      } else if (ref) {
        if ((long && stop >= ref - CENT) || (!long && stop <= ref + CENT)) {
          later.push(`stop: the stop ${priceText(stop)} must be ${long ? "below" : "above"} the entry ${priceText(ref)} for a ${side}`);
        } else {
          const riskC = Math.trunc(pythonRound(Math.abs(ref - stop) * 100, 0));
          riskPs = riskC / 100;
          const shares = q !== null ? q : ((value ?? 0) / ref);
          maxLoss = pythonRound(shares * riskPs, 2);
          const cap = asNumber(cfg.max_loss_per_trade_usd);
          if (cap && maxLoss > cap + CENT) {
            later.push(`loss: ${numText(shares)} shares x ${priceText(riskPs)} risk a share = ${moneyText(maxLoss)} at the stop, over your ${moneyText(cap)} max loss per trade`);
          }
          const minRr = asNumber(cfg.min_reward_risk);
          if (target) {
            if ((long && target <= ref + CENT) || (!long && target >= ref - CENT)) {
              later.push(`target: the target ${priceText(target)} must be ${long ? "above" : "below"} the entry ${priceText(ref)}`);
            } else {
              rr = pythonRound(Math.trunc(pythonRound(Math.abs(target - ref) * 100, 0)) / riskC, 2);
              if (minRr && rr < minRr - 1e-9) {
                later.push(`reward:risk: ${rr.toFixed(2)} (target ${priceText(target)}, entry ${priceText(ref)}, stop ${priceText(stop)}) is under your minimum ${numText(minRr)}`);
              }
            }
          } else if (minRr) {
            later.push(`reward:risk: no target to measure it against (min_reward_risk ${numText(minRr)})`);
          }
        }
      }
      const daily = asNumber(cfg.max_daily_loss_usd);
      if (daily && maxLoss !== null) {
        const used = lossToday + batchLoss;
        if (used + maxLoss > daily + CENT) {
          later.push(`daily loss: ${moneyText(used)} already at risk today plus ${moneyText(maxLoss)} for this one = ${moneyText(used + maxLoss)}, over your ${moneyText(daily)} daily loss limit`);
        }
      }
      const capT = Math.trunc(Number(cfg.max_trades_per_day || 0));
      if (capT && entriesToday.length + batchEntries >= capT) {
        later.push(`trades: ${entriesToday.length} entries placed today plus ${batchEntries} passed earlier in this batch, your limit is ${capT} a day`);
      }
      later.push(...window.reasons);
      if (cfg.pdt_guard && pdt.count >= 3) {
        later.push(`pdt: ${pdt.count} day trades in the last 5 business days (${pdt.list.join(", ")}); a 4th trips the pattern-day-trader rule your broker applies ("pdt_guard": true)`);
      }
      if (stop && ref && riskPs) {
        info.push(`entry ${priceText(ref)} (${REF_WORDS[refFrom ?? ""] ?? refFrom}), stop ${priceText(stop)}, target ${target ? priceText(target) : "none"}: risk ${priceText(riskPs)} a share`);
        info.push(`max loss ${moneyText(maxLoss ?? 0)}${asNumber(cfg.max_loss_per_trade_usd) ? ` (limit ${moneyText(Number(cfg.max_loss_per_trade_usd))})` : ""}, reward:risk ${rr !== null ? rr.toFixed(2) : "n/a"}${asNumber(cfg.min_reward_risk) ? ` (min ${numText(Number(cfg.min_reward_risk))})` : ""}`);
      }
      if (daily || capT) {
        info.push(`today before this: ${entriesToday.length + batchEntries} of ${capT || "unlimited"} trades, ${moneyText(lossToday + batchLoss)} of ${daily ? moneyText(daily) : "no limit on"} daily loss`);
      }
    }

    const key = `${sym}|${side}`;
    if (seen.has(key)) later.push(`duplicate: a second ${side} ${sym} in this batch`);
    if (placedKeys.has(key)) later.push(`duplicate: a ${side} ${sym} was already placed today`);
    const passedSoFar = results.filter((item) => item.verdict === "PASS").length;
    const capN = Math.trunc(Number(cfg.max_orders_per_day || 0));
    if (capN && countToday + passedSoFar >= capN) {
      later.push(`daily limit: ${countToday} placed today plus ${passedSoFar} passed earlier in this batch, your limit is ${capN} a day`);
    }
    seen.add(key);

    if (kind === "entry") reasons.push(...later);
    else warns.push(...later.map((item) => `exit, not blocked: ${item}`));

    const verdict = reasons.length > 0 ? "BLOCK" : "PASS";
    if (verdict === "PASS") {
      if (kind === "entry" && (side === "buy" || side === "sell")) {
        batchEntries += 1;
        batchLoss += maxLoss ?? 0;
      }
      if (side === "buy") {
        if (value !== null) {
          acct.cash -= value;
          acct.values[sym] = (acct.values[sym] ?? 0) + value;
        }
        if (q !== null) acct.shares[sym] = held + q;
        else if (ref && value !== null) acct.shares[sym] = held + value / ref;
      } else if (side === "sell") {
        if (value !== null) {
          acct.cash += value;
          acct.values[sym] = Math.max((acct.values[sym] ?? 0) - value, 0);
        }
        if (q !== null) acct.shares[sym] = held - q;
        else if (ref && value !== null) acct.shares[sym] = held - value / ref;
      }
    }
    results.push({
      index,
      symbol: sym,
      side,
      kind,
      amount: notional !== undefined && notional !== null ? moneyText(asNumber(notional) ?? 0) : `${String(qty)} shares`,
      value_usd: value !== null ? pythonRound(value, 2) : null,
      entry_ref: ref ? pythonRound(ref, 2) : null,
      entry_ref_from: refFrom,
      stop,
      target,
      risk_per_share: riskPs,
      max_loss: maxLoss,
      reward_risk: rr,
      fingerprint: fingerprint(order),
      verdict,
      reasons,
      warnings: warns,
      info,
    });
  });

  return {
    date: today,
    now_new_york: `${stamp.dateKey} ${pad(stamp.hour)}:${pad(stamp.minute)}`,
    paper: Boolean(cfg.paper),
    results,
    pass: results.filter((item) => item.verdict === "PASS").length,
    block: results.filter((item) => item.verdict === "BLOCK").length,
    warnings: topWarn,
    cash_after: pythonRound(acct.cash, 2),
    today: {
      orders_placed: countToday,
      entries_placed: entriesToday.length,
      loss_at_risk: pythonRound(lossToday, 2),
      day_trades_5d: cfg.pdt_guard ? pdt.count : null,
    },
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
  };
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
