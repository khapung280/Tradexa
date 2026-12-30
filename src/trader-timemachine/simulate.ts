import { BAND_PATHS, BAND_Q, HIST_BINS, SAMPLE_PATHS, SESSION_BARS } from "./clock.js";
import { pythonRound } from "./round.js";
import { PythonRandom } from "./rng.js";
import type { TmMc, TmSide } from "./types.js";

export function pct(sorted: readonly number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.trunc(q * sorted.length))] ?? 0;
}

export function simulate(input: {
  readonly pool: readonly (readonly (readonly number[])[])[];
  readonly entry: number;
  readonly stop: number;
  readonly target: number;
  readonly k: number;
  readonly last: number;
  readonly replays: number;
  readonly seed: number;
  readonly window: number;
  readonly side: TmSide;
}): Omit<TmMc, "until" | "pool_sessions" | "pool_from" | "pool_to" | "band_times"> {
  const long = input.side === "buy";
  const risk = long ? input.entry - input.stop : input.stop - input.entry;
  const rTarget = pythonRound((long ? input.target - input.entry : input.entry - input.target) / risk, 4);

  const slot = (rng: PythonRandom, i: number): number => {
    if (input.window === 0) return i;
    return Math.min(SESSION_BARS - 1, Math.max(1, i + rng.randint(-input.window, input.window)));
  };

  let rng = new PythonRandom(input.seed);
  const outcomes: Array<"target" | "stop" | "close"> = [];
  const closes: number[] = [];
  const paths: number[][] = [];
  for (let n = 0; n < input.replays; n += 1) {
    let price = input.entry;
    let outcome: "target" | "stop" | null = null;
    const keep = n < SAMPLE_PATHS;
    const path = [input.entry];
    for (let i = input.k + 1; i <= input.last; i += 1) {
      const drawn = rng.choice(input.pool[slot(rng, i)] ?? []);
      const high = price * (drawn[1] ?? 0);
      const low = price * (drawn[2] ?? 0);
      const close = price * (drawn[3] ?? 0);
      if (outcome === null) {
        if (long) {
          if (low <= input.stop) outcome = "stop";
          else if (high >= input.target) outcome = "target";
        } else if (high >= input.stop) outcome = "stop";
        else if (low <= input.target) outcome = "target";
      }
      price = close;
      if (keep) path.push(pythonRound(price, 2));
    }
    outcomes.push(outcome ?? "close");
    closes.push(price);
    if (keep) paths.push(path);
  }
  const count = {
    target: outcomes.filter((item) => item === "target").length,
    stop: outcomes.filter((item) => item === "stop").length,
    close: outcomes.filter((item) => item === "close").length,
  };
  const green = outcomes.filter((outcome, index) => {
    const close = closes[index] ?? input.entry;
    return outcome === "target" || (outcome === "close" && (long ? close > input.entry : close < input.entry));
  }).length;
  const rs = outcomes.map((outcome, index) => {
    if (outcome === "target") return rTarget;
    if (outcome === "stop") return -1;
    const close = closes[index] ?? input.entry;
    return (long ? close - input.entry : input.entry - close) / risk;
  });
  const sorted = [...closes].sort((a, b) => a - b);

  rng = new PythonRandom(input.seed);
  const allPaths: number[][] = [];
  for (let n = 0; n < BAND_PATHS; n += 1) {
    let price = input.entry;
    const path = [input.entry];
    for (let i = input.k + 1; i <= input.last; i += 1) {
      const drawn = rng.choice(input.pool[slot(rng, i)] ?? []);
      price *= drawn[3] ?? 1;
      path.push(price);
    }
    allPaths.push(path);
  }
  const bands: number[][] = [];
  for (let j = 0; j <= input.last - input.k; j += 1) {
    const col = allPaths.map((path) => path[j] ?? input.entry).sort((a, b) => a - b);
    bands.push(BAND_Q.map((q) => pythonRound(pct(col, q), 2)));
  }
  const lo = pct(sorted, 0.01);
  const hi = pct(sorted, 0.99);
  const width = (hi - lo) / HIST_BINS;
  const bins = Array.from({ length: HIST_BINS }, () => 0);
  for (const close of sorted) {
    const bin = width > 0 ? Math.trunc((close - lo) / width) : 0;
    if (bin >= 0 && bin < HIST_BINS) bins[bin] = (bins[bin] ?? 0) + 1;
  }
  return {
    replays: input.replays,
    seed: input.seed,
    window: input.window,
    bars_left: input.last - input.k,
    p_target: pythonRound(count.target / input.replays, 4),
    p_stop: pythonRound(count.stop / input.replays, 4),
    p_neither: pythonRound(count.close / input.replays, 4),
    p_green: pythonRound(green / input.replays, 4),
    median_close: pythonRound(pct(sorted, 0.5), 2),
    p5_close: pythonRound(pct(sorted, 0.05), 2),
    p95_close: pythonRound(pct(sorted, 0.95), 2),
    avg_R: pythonRound(mean(rs), 3),
    r_at_target: rTarget,
    band_paths: BAND_PATHS,
    bands,
    sample_paths: paths,
    hist: { lo: pythonRound(lo, 2), hi: pythonRound(hi, 2), bins },
  };
}

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}
