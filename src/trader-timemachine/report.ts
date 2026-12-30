import { WEEKDAYS } from "./clock.js";
import type { TmDocument } from "./types.js";

export function reportTimemachine(doc: TmDocument): string[] {
  const plan = doc.plan;
  const mc = doc.mc;
  const history = doc.history;
  const long = plan.side === "buy";
  const until = clock12From(mc.until);
  const weekday = WEEKDAYS[weekdayIndex(plan.date)] ?? "";
  const lines = [
    `${plan.symbol} ${plan.side}, ${weekday} ${plan.date}: entry ${plan.entry.toFixed(2)} at ${plan.entry_time} (bar ${plan.entry_bar}), stop ${plan.stop.toFixed(2)}, target ${plan.target.toFixed(2)} (${formatG(plan.target_r)}R, risk ${plan.risk_per_share.toFixed(2)} a share).`,
    `${mc.replays.toLocaleString("en-US")} replays of the rest of the session, ${plan.entry_time} to ${until} (${mc.bars_left} five-minute bars), seed ${mc.seed}.`,
    `Each bar is drawn whole from ${plan.symbol}'s own 5-min bars at the same time of day (+-${mc.window} bars) over its last ${mc.pool_sessions} full sessions (${mc.pool_from} to ${mc.pool_to}).`,
    "",
    `  target first   ${pc(mc.p_target)}`,
    `  stop first     ${pc(mc.p_stop)}`,
    `  neither        ${pc(mc.p_neither).padEnd(8)} still open at ${until}`,
    `  green          ${pc(mc.p_green).padEnd(8)} target first, or ${long ? "above" : "below"} the entry at ${until}`,
    "",
    `  Price at ${until}: median ${mc.median_close.toFixed(2)}, 90 % of replays between ${mc.p5_close.toFixed(2)} and ${mc.p95_close.toFixed(2)}.`,
    `  Average R: ${signed(mc.avg_R, 3)} (R = the ${plan.risk_per_share.toFixed(2)} risk: ${mc.r_at_target >= 0 ? "+" : ""}${formatG(mc.r_at_target)}R at the target, -1R at the stop).`,
    "",
  ];
  if (history.rule !== null) {
    const rule = history.rule;
    const stopWords = rule.stop_rule === "or_mid"
      ? "opening-range midpoint"
      : rule.stop_rule === "or_low"
        ? "opening-range low"
        : rule.stop_rule === "or_high"
          ? "opening-range high"
          : `${(rule.stop_pct ?? 0).toFixed(2)} % from the entry`;
    if (history.triggered > 0) {
      lines.push(
        `History: the same rule (${rule.or_minutes}-min opening range, stop at the ${stopWords}, ${formatG(rule.target_r)}R target) on each of those ${history.sessions} real sessions fired ${history.triggered} times: ${history.target ?? 0} target, ${history.stop ?? 0} stop, ${history.close ?? 0} neither. Average R ${signed(history.avg_R ?? 0, 3)}.`,
      );
    } else {
      lines.push(`History: the same rule never fired in those ${history.sessions} sessions.`);
    }
  } else {
    lines.push(`History: ${history.note ?? "skipped."}`);
  }
  lines.push("", doc.verdict, ...doc.verdict_notes, "");
  for (const warning of doc.warnings) lines.push(`Note: ${warning}.`);
  if (doc.data.short_sessions_left_out.length > 0) {
    lines.push(`Left out ${doc.data.short_sessions_left_out.length} short session(s) (half days or gaps): ${doc.data.short_sessions_left_out.map((item) => item.date).join(", ")}.`);
  }
  lines.push(`${doc.note} Repeat this run with --seed ${mc.seed}.`);
  lines.push("Simulated odds are not historical observations and not a prediction of future results.");
  return lines;
}

export function renderChart(doc: TmDocument, height = 17): string[] {
  const plan = doc.plan;
  const mc = doc.mc;
  const bands = mc.bands;
  const times = mc.band_times;
  let lo = Math.min(...bands.map((band) => band[0] ?? plan.entry), plan.stop, plan.target);
  let hi = Math.max(...bands.map((band) => band[4] ?? plan.entry), plan.stop, plan.target);
  const pad = (hi - lo) * 0.04 || 0.01;
  lo -= pad;
  hi += pad;
  const step = (hi - lo) / (height - 1);
  const row = (price: number): number => Math.max(0, Math.min(height - 1, Math.round((hi - price) / step)));
  const grid = Array.from({ length: height }, () => Array.from({ length: bands.length }, () => " "));
  for (let j = 0; j < bands.length; j += 1) {
    const band = bands[j] ?? [];
    const r5 = row(band[0] ?? plan.entry);
    const r25 = row(band[1] ?? plan.entry);
    const r50 = row(band[2] ?? plan.entry);
    const r75 = row(band[3] ?? plan.entry);
    const r95 = row(band[4] ?? plan.entry);
    for (let r = r95; r <= r5; r += 1) grid[r]![j] = ".";
    for (let r = r75; r <= r25; r += 1) grid[r]![j] = ":";
    grid[r50]![j] = "*";
  }
  const marks = new Map<number, string>();
  marks.set(row(plan.target), "target");
  marks.set(row(plan.stop), "stop");
  if (!marks.has(row(plan.entry))) marks.set(row(plan.entry), "entry");
  for (const r of [row(plan.target), row(plan.stop)]) {
    grid[r] = (grid[r] ?? []).map((ch) => (ch === " " ? "-" : ch));
  }
  const out = [`${plan.symbol} ${plan.date}, ${mc.band_paths.toLocaleString("en-US")} replay paths from the ${plan.entry_time} entry (seed ${mc.seed})`];
  for (let r = 0; r < height; r += 1) {
    const label = marks.get(r);
    const price = label === "target" ? plan.target : label === "stop" ? plan.stop : label === "entry" ? plan.entry : hi - r * step;
    const left = label !== undefined || r === 0 || r === height - 1 ? `${price.toFixed(2).padStart(9)} |` : "          |";
    out.push(`${left}${(grid[r] ?? []).join("")}${label !== undefined ? `  ${label}` : ""}`);
  }
  const axis = Array.from({ length: bands.length }, () => " ");
  for (const j of [...new Set([0, Math.floor(bands.length / 2), bands.length - 1])]) {
    const t = times[j] ?? "00:00";
    const lab = `${Number(t.slice(0, 2)) % 12 || 12}:${t.slice(3)}`;
    const start = Math.max(0, Math.min(j, bands.length - lab.length));
    for (let i = 0; i < lab.length; i += 1) axis[start + i] = lab[i] ?? " ";
  }
  out.push(`          +${"-".repeat(bands.length)}`);
  out.push(`           ${axis.join("")}`);
  out.push("* median   : middle half of the paths   . 90 % of the paths   - stop and target");
  return out;
}

function pc(value: number): string {
  return `${(100 * value).toFixed(1)} %`;
}

function signed(value: number, digits: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}`;
}

function formatG(value: number): string {
  return Number.isInteger(value) ? String(value) : String(value);
}

function clock12From(hhmm: string): string {
  const hour = Number(hhmm.slice(0, 2));
  const minute = hhmm.slice(3);
  return `${hour % 12 || 12}:${minute} ${hour < 12 ? "AM" : "PM"}`;
}

function weekdayIndex(dateKey: string): number {
  const date = new Date(`${dateKey}T00:00:00Z`);
  return (date.getUTCDay() + 6) % 7;
}
