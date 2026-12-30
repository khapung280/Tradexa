import { existsSync, readFileSync } from "node:fs";
import { TraderPaperSimError } from "./errors.js";
import type { PaperSimConfig, PaperSimFillModel, PaperSimMode } from "./types.js";

const FILL_MODELS = new Set<PaperSimFillModel>(["next_bar_open", "touch_through", "volume_partial"]);
const MODES = new Set<PaperSimMode>(["replay", "session"]);

/** Conservative operational defaults. Initial cash is never defaulted. */
export const PAPERSIM_DEFAULTS = {
  commission_per_share: 0.005,
  fee_bps: 0,
  slippage_bps: 5,
  fill_model: "next_bar_open" as const,
  max_position_shares: 100,
  max_position_usd: 4000,
  freshness_minutes: 15,
  simulation_mode: "replay" as const,
  seed: 19,
  volume_participation: 0.1,
  interval: "5m" as const,
};

export function loadPaperSimConfig(path: string): PaperSimConfig {
  if (!existsSync(path)) {
    throw new TraderPaperSimError(`no PaperSim config at ${path}: set initial_cash explicitly. Simulated cash is not taken from a real account or trader/config.json.`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  } catch (error) {
    throw new TraderPaperSimError(`${path} is not valid JSON: ${error instanceof Error ? error.message : "invalid"}`);
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TraderPaperSimError(`${path} is not a PaperSim config object`);
  }
  const doc = raw as Record<string, unknown>;
  const initial = numberOf(doc.initial_cash);
  if (initial === null || !(initial > 0)) {
    throw new TraderPaperSimError("PaperSim requires an explicit initial_cash greater than 0. No simulated balance was invented.");
  }
  const fill = String(doc.fill_model ?? PAPERSIM_DEFAULTS.fill_model);
  if (!FILL_MODELS.has(fill as PaperSimFillModel)) {
    throw new TraderPaperSimError(`fill_model must be next_bar_open, touch_through, or volume_partial, got ${JSON.stringify(doc.fill_model)}`);
  }
  const mode = String(doc.simulation_mode ?? PAPERSIM_DEFAULTS.simulation_mode);
  if (!MODES.has(mode as PaperSimMode)) {
    throw new TraderPaperSimError(`simulation_mode must be replay or session, got ${JSON.stringify(doc.simulation_mode)}`);
  }
  const interval = String(doc.interval ?? "5m");
  if (interval !== "5m") throw new TraderPaperSimError("PaperSim uses completed 5-minute bars only");
  return {
    initial_cash: initial,
    commission_per_share: positiveOr(doc.commission_per_share, PAPERSIM_DEFAULTS.commission_per_share, "commission_per_share"),
    fee_bps: nonNegative(doc.fee_bps, PAPERSIM_DEFAULTS.fee_bps, "fee_bps"),
    slippage_bps: nonNegative(doc.slippage_bps, PAPERSIM_DEFAULTS.slippage_bps, "slippage_bps"),
    fill_model: fill as PaperSimFillModel,
    max_position_shares: positiveOr(doc.max_position_shares, PAPERSIM_DEFAULTS.max_position_shares, "max_position_shares"),
    max_position_usd: positiveOr(doc.max_position_usd, PAPERSIM_DEFAULTS.max_position_usd, "max_position_usd"),
    freshness_minutes: positiveOr(doc.freshness_minutes, PAPERSIM_DEFAULTS.freshness_minutes, "freshness_minutes"),
    simulation_mode: mode as PaperSimMode,
    seed: integerOr(doc.seed, PAPERSIM_DEFAULTS.seed, "seed"),
    volume_participation: participation(doc.volume_participation),
    interval: "5m",
  };
}

function numberOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function positiveOr(value: unknown, fallback: number, name: string): number {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = numberOf(value);
  if (parsed === null || !(parsed > 0)) throw new TraderPaperSimError(`${name} must be greater than 0`);
  return parsed;
}

function nonNegative(value: unknown, fallback: number, name: string): number {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = numberOf(value);
  if (parsed === null || parsed < 0) throw new TraderPaperSimError(`${name} must be 0 or greater`);
  return parsed;
}

function integerOr(value: unknown, fallback: number, name: string): number {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = numberOf(value);
  if (parsed === null || !Number.isInteger(parsed)) throw new TraderPaperSimError(`${name} must be an integer`);
  return parsed;
}

function participation(value: unknown): number {
  if (value === undefined || value === null || value === "") return PAPERSIM_DEFAULTS.volume_participation;
  const parsed = numberOf(value);
  if (parsed === null || !(parsed > 0) || parsed > 1) {
    throw new TraderPaperSimError("volume_participation must be greater than 0 and at most 1");
  }
  return parsed;
}
