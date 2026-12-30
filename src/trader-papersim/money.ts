export function roundCent(value: number): number {
  return Math.floor(value * 100 + 0.5 + 1e-9) / 100;
}

export function slipPrice(price: number, bps: number, side: "buy" | "sell"): number {
  const delta = price * (bps / 10_000);
  return roundCent(side === "buy" ? price + delta : price - delta);
}

export function feeFor(qty: number, price: number, commissionPerShare: number, feeBps: number): number {
  return roundCent(qty * commissionPerShare + (qty * price * feeBps) / 10_000);
}

export function slippageCost(marketPrice: number, fillPrice: number, qty: number): number {
  return roundCent(Math.abs(fillPrice - marketPrice) * qty);
}
