import { COIN_FLIP, MANY_NEITHER, STRONG, clock12 } from "./clock.js";
import type { TmMc } from "./types.js";

export function until12(mc: Pick<TmMc, "until">): string {
  const until = mc.until || "16:00";
  return clock12(Number(until.slice(0, 2)) * 60 + Number(until.slice(3)));
}

export function lean(mc: Pick<TmMc, "p_target" | "p_stop" | "r_at_target">): { gap: number; share: number; even: number } | null {
  if (mc.p_target + mc.p_stop <= 0) return null;
  const r = mc.r_at_target || 1;
  const share = mc.p_target / (mc.p_target + mc.p_stop);
  const even = 1 / (1 + r);
  return { gap: share - even, share, even };
}

export function verdict(mc: Pick<TmMc, "p_target" | "p_stop" | "r_at_target" | "until">): string {
  const lv = lean(mc);
  if (lv === null) {
    return `No replay reached the target or the stop by ${until12(mc)}: the price at ${until12(mc)} decides every one.`;
  }
  const r = mc.r_at_target || 1;
  const oneR = Math.abs(r - 1) < 0.005;
  let head: string;
  if (Math.abs(lv.gap) < COIN_FLIP) head = oneR ? "Close to a coin flip" : "Close to break-even";
  else if (Math.abs(lv.gap) < STRONG) head = lv.gap > 0 ? "Leans toward the target" : "Leans toward the stop";
  else head = lv.gap > 0 ? "Strongly toward the target" : "Strongly toward the stop";
  const odds = `target first ${(100 * mc.p_target).toFixed(1)} % vs stop first ${(100 * mc.p_stop).toFixed(1)} %`;
  if (oneR) return `${head}: ${odds}.`;
  return `${head}: at ${formatR(r)}R the target has to come first in ${Math.round(100 * lv.even)} % of the replays that hit one side; it did in ${Math.round(100 * lv.share)} % (${odds}).`;
}

export function verdictNotes(mc: Pick<TmMc, "p_target" | "p_stop" | "p_neither" | "r_at_target" | "avg_R" | "until">): string[] {
  const notes: string[] = [];
  if (mc.p_neither > MANY_NEITHER && lean(mc) !== null) {
    notes.push(`${(100 * mc.p_neither).toFixed(1)} % of the replays hit neither by ${until12(mc)}; the price at ${until12(mc)} decides those.`);
  }
  const lv = lean(mc);
  if (lv !== null && Math.abs(lv.gap) >= COIN_FLIP && mc.avg_R !== 0 && (mc.avg_R > 0) !== (lv.gap > 0)) {
    const signed = `${mc.avg_R > 0 ? "+" : ""}${mc.avg_R.toFixed(3)}`;
    notes.push(`Average R is ${signed} all the same: the replays that hit neither pull it the other way.`);
  }
  return notes;
}

function formatR(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}
