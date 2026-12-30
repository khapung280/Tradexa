import { TraderExitError } from "./errors.js";

export type Dec = {
  readonly unscaled: bigint;
  readonly scale: number;
};

export function parseDec(value: number | string, what = "a number"): Dec {
  const text = typeof value === "number" ? numberText(value) : String(value).trim().replace(/^\$/, "").replace(/,/g, "");
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (match === null) throw new TraderExitError(`${what} is not a number: ${JSON.stringify(value)}`);
  const sign = match[1] === "-" ? -1n : 1n;
  const whole = match[2] ?? "0";
  const frac = match[3] ?? "";
  return normalize({ unscaled: sign * BigInt(`${whole}${frac}`), scale: frac.length });
}

export function decFromCents(cents: bigint): Dec {
  return normalize({ unscaled: cents, scale: 2 });
}

export function addDec(left: Dec, right: Dec): Dec {
  const scale = Math.max(left.scale, right.scale);
  return normalize({ unscaled: scaleTo(left, scale) + scaleTo(right, scale), scale });
}

export function subDec(left: Dec, right: Dec): Dec {
  const scale = Math.max(left.scale, right.scale);
  return normalize({ unscaled: scaleTo(left, scale) - scaleTo(right, scale), scale });
}

export function mulDec(left: Dec, right: Dec): Dec {
  return normalize({ unscaled: left.unscaled * right.unscaled, scale: left.scale + right.scale });
}

export function divDec(left: Dec, right: Dec, scale = 12): Dec {
  if (right.unscaled === 0n) throw new TraderExitError("division by zero");
  const bump = scale + right.scale - left.scale;
  const numerator = bump >= 0 ? left.unscaled * 10n ** BigInt(bump) : left.unscaled;
  const denominator = bump >= 0 ? right.unscaled : right.unscaled * 10n ** BigInt(-bump);
  const negative = (numerator < 0n) !== (denominator < 0n);
  const absNum = numerator < 0n ? -numerator : numerator;
  const absDen = denominator < 0n ? -denominator : denominator;
  const quotient = absNum / absDen;
  return normalize({ unscaled: negative ? -quotient : quotient, scale });
}

export function cmpDec(left: Dec, right: Dec): number {
  const scale = Math.max(left.scale, right.scale);
  const delta = scaleTo(left, scale) - scaleTo(right, scale);
  return delta === 0n ? 0 : delta > 0n ? 1 : -1;
}

export function halfUp(value: Dec, scale: number): Dec {
  return rescale(value, scale, "half-up");
}

export function floorTo(value: Dec, scale: number): Dec {
  return rescale(value, scale, "floor");
}

export function centsHalfUp(value: number | string | Dec): Dec {
  return halfUp(typeof value === "object" ? value : parseDec(value), 2);
}

export function centsFloor(value: number | string | Dec): Dec {
  return floorTo(typeof value === "object" ? value : parseDec(value), 2);
}

export function decToNumber(value: Dec): number {
  return Number(formatDec(value));
}

export function formatDec(value: Dec): string {
  const negative = value.unscaled < 0n;
  const digits = (negative ? -value.unscaled : value.unscaled).toString().padStart(value.scale + 1, "0");
  const whole = value.scale === 0 ? digits : digits.slice(0, -value.scale);
  const frac = value.scale === 0 ? "" : digits.slice(-value.scale);
  return `${negative ? "-" : ""}${whole}${frac === "" ? "" : `.${frac}`}`;
}

export function formatFixed(value: Dec, scale: number): string {
  const rounded = halfUp(value, scale);
  let unscaled = rounded.unscaled;
  if (rounded.scale < scale) unscaled *= 10n ** BigInt(scale - rounded.scale);
  const negative = unscaled < 0n;
  const digits = (negative ? -unscaled : unscaled).toString().padStart(scale + 1, "0");
  if (scale === 0) return `${negative ? "-" : ""}${digits}`;
  return `${negative ? "-" : ""}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

export function formatCents(value: Dec): string {
  return formatFixed(value, 2);
}

export function formatMoney(value: Dec): string {
  const cents = formatCents(value);
  const negative = cents.startsWith("-");
  const [whole, frac] = (negative ? cents.slice(1) : cents).split(".");
  const grouped = (whole ?? "0").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}$${grouped}.${frac ?? "00"}`;
}

export function formatPlain(value: Dec): string {
  const text = formatDec(normalize(value));
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

export function formatRatio(value: Dec): string {
  const text = formatFixed(value, 2);
  return text.endsWith("0") ? text.slice(0, -1) : text;
}

export function pythonRound(value: number, digits: number): number {
  if (!Number.isFinite(value)) throw new TraderExitError(`a number is not a number: ${JSON.stringify(value)}`);
  const factor = 10 ** digits;
  const scaled = value * factor;
  const floor = Math.floor(scaled);
  const diff = scaled - floor;
  if (diff > 0.5) return (floor + 1) / factor;
  if (diff < 0.5) return floor / factor;
  return (floor % 2 === 0 ? floor : floor + 1) / factor;
}

function numberText(value: number): string {
  if (!Number.isFinite(value)) throw new TraderExitError(`a number is not a number: ${JSON.stringify(value)}`);
  return String(value);
}

function scaleTo(value: Dec, scale: number): bigint {
  if (scale === value.scale) return value.unscaled;
  if (scale > value.scale) return value.unscaled * 10n ** BigInt(scale - value.scale);
  return value.unscaled / 10n ** BigInt(value.scale - scale);
}

function rescale(value: Dec, scale: number, mode: "half-up" | "floor"): Dec {
  if (value.scale === scale) return value;
  if (value.scale < scale) return normalize({ unscaled: value.unscaled * 10n ** BigInt(scale - value.scale), scale });
  const factor = 10n ** BigInt(value.scale - scale);
  const negative = value.unscaled < 0n;
  const abs = negative ? -value.unscaled : value.unscaled;
  let quotient = abs / factor;
  const remainder = abs % factor;
  if (mode === "half-up" && remainder * 2n >= factor) quotient += 1n;
  if (mode === "floor" && negative && remainder !== 0n) quotient += 1n;
  return normalize({ unscaled: negative ? -quotient : quotient, scale });
}

function normalize(value: Dec): Dec {
  let unscaled = value.unscaled;
  let scale = value.scale;
  while (scale > 0 && unscaled % 10n === 0n) {
    unscaled /= 10n;
    scale -= 1;
  }
  return { unscaled, scale };
}
