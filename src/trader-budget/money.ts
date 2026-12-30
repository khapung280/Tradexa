const EPS = 1e-9;

/** Python 3 round(): half-even. */
export function pythonRound(value: number, digits = 0): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  const scaled = value * factor;
  const sign = scaled < 0 ? -1 : 1;
  const abs = Math.abs(scaled);
  const floor = Math.floor(abs);
  const frac = abs - floor;
  let rounded = floor;
  if (frac > 0.5) rounded = floor + 1;
  else if (frac === 0.5) rounded = floor % 2 === 0 ? floor : floor + 1;
  const result = (sign * rounded) / factor;
  return result === 0 ? 0 : result;
}

/** Round a price to the cent, half up, matching size.py round_cent. */
export function roundCent(value: number): number {
  return Math.floor(value * 100 + 0.5 + EPS) / 100;
}

/** Whole shares that fit in usd at perShare, using integer cents. */
export function sharesFor(usd: number, perShare: number): number {
  const units = Math.trunc(pythonRound(usd * 100, 0));
  const price = Math.trunc(pythonRound(perShare * 100, 0));
  if (price <= 0 || units <= 0) return 0;
  return Math.floor(units / price);
}

export function priceText(value: number): string {
  return roundCent(value).toFixed(2);
}

export function numText(value: number): string {
  const rounded = pythonRound(value, 2);
  if (Math.abs(rounded - pythonRound(rounded, 0)) < 0.005) return String(Math.trunc(pythonRound(rounded, 0)));
  return rounded.toFixed(2);
}

export function moneyText(value: number): string {
  if (Math.abs(value - pythonRound(value, 0)) < 0.005) {
    return `$${pythonRound(value, 0).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  }
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export { EPS };
