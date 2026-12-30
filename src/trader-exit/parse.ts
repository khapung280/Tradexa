import { TraderExitError } from "./errors.js";
import { cmpDec, parseDec, type Dec } from "./money.js";

export function parseStop(text: string): { rule: "or_mid" | "or_low" | "price" | "pct" | "atr"; param: Dec | null } {
  const value = text.trim().toLowerCase();
  if (value === "or-mid" || value === "or_mid" || value === "mid" || value === "or-midpoint") return { rule: "or_mid", param: null };
  if (value === "or-low" || value === "or_low" || value === "low") return { rule: "or_low", param: null };
  const match = /^(price|pct|atr):\s*\$?([0-9][0-9,]*\.?[0-9]*)$/.exec(value);
  if (match === null) throw new TraderExitError(`--stop is or-mid, or-low, price:X, pct:X or atr:K (got ${JSON.stringify(text)})`);
  const kind = match[1] as "price" | "pct" | "atr";
  const amount = parseDec(match[2] ?? "", "--stop");
  if (cmpDec(amount, parseDec(0)) <= 0) throw new TraderExitError(`--stop ${kind} needs a number above 0`);
  if (kind === "pct" && cmpDec(amount, parseDec(100)) >= 0) throw new TraderExitError("--stop pct:X needs X under 100");
  return { rule: kind, param: amount };
}

export function parseTarget(text: string): { rule: "r" | "price"; param: Dec } {
  const value = text.trim();
  const rMatch = /^([0-9]*\.?[0-9]+)\s*[Rr]$/.exec(value);
  if (rMatch !== null) {
    const multiple = parseDec(rMatch[1] ?? "", "--target");
    if (cmpDec(multiple, parseDec(0)) <= 0) throw new TraderExitError("--target needs an R multiple above 0, like 1R or 2R");
    return { rule: "r", param: multiple };
  }
  const priceMatch = /^price:\s*\$?([0-9][0-9,]*\.?[0-9]*)$/.exec(value.toLowerCase());
  if (priceMatch !== null) return { rule: "price", param: parseDec(priceMatch[1] ?? "", "--target") };
  throw new TraderExitError(`--target is 2R, 1R, 1.5R ... or price:X (got ${JSON.stringify(text)})`);
}

export function parseClock(text: string, what: string): { hour: number; minute: number } {
  const match = /^\s*(\d{1,2}):(\d{2})\s*([AaPp][Mm])?\s*$/.exec(text);
  if (match === null) throw new TraderExitError(`${what} wants a time like 10:15 AM, not ${JSON.stringify(text)}`);
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const suffix = match[3];
  if (suffix !== undefined) {
    if (hour < 1 || hour > 12) throw new TraderExitError(`${what} wants a time like 10:15 AM, not ${JSON.stringify(text)}`);
    hour = (hour % 12) + (suffix.toUpperCase() === "PM" ? 12 : 0);
  }
  if (hour > 23 || minute > 59) throw new TraderExitError(`${what} wants a time like 10:15 AM, not ${JSON.stringify(text)}`);
  return { hour, minute };
}
