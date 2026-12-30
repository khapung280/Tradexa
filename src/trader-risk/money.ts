import { pythonRound } from "../trader-budget/money.js";

export { pythonRound };

export function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function centPrice(value: number): number {
  return Math.trunc(value * 100 + 0.5 + 1e-9) / 100;
}

export function moneyText(value: number): string {
  const text = value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `$${text.replace(/\.00$/, "")}`;
}

export function priceText(value: number): string {
  return value.toFixed(2);
}

export function pctText(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

export function numText(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
}
