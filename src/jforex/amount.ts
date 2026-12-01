export const BASE_UNITS_PER_STANDARD_LOT = 100_000n;
export const BASE_UNITS_PER_API_AMOUNT = 1_000_000n;

export type AmountSpec = {
  minContracts: bigint;
  incrementContracts: bigint;
  amountPerContract: bigint;
};

/** SDK constructor defaults for forex. A connected account can override the trade-amount fields. */
export const EURUSD_SDK_DEFAULT_SPEC: AmountSpec = {
  minContracts: 1_000n,
  incrementContracts: 1n,
  amountPerContract: 1n,
};

export type AmountSuccess = {
  ok: true;
  lots: string;
  baseUnits: string;
  contracts: string;
  apiAmount: string;
};

export type AmountFailure = {
  ok: false;
  error: "invalid_amount" | "below_minimum" | "unsupported_increment" | "invalid_spec";
};

export type AmountResult = AmountSuccess | AmountFailure;

export function convertLots(lots: number, spec: AmountSpec): AmountResult {
  if (typeof lots !== "number" || !Number.isFinite(lots) || lots <= 0) {
    return { ok: false, error: "invalid_amount" };
  }
  return convertLotText(lots.toString(), spec);
}

export function convertBaseUnits(units: bigint, spec: AmountSpec): AmountResult {
  if (units <= 0n) {
    return { ok: false, error: "invalid_amount" };
  }
  const whole = units / BASE_UNITS_PER_STANDARD_LOT;
  const fraction = units % BASE_UNITS_PER_STANDARD_LOT;
  const lots = fraction === 0n
    ? whole.toString()
    : `${whole.toString()}.${fraction.toString().padStart(5, "0").replace(/0+$/, "")}`;
  return convertLotText(lots, spec);
}

export function convertLotText(lots: string, spec: AmountSpec): AmountResult {
  if (spec.minContracts <= 0n || spec.incrementContracts <= 0n || spec.amountPerContract <= 0n) {
    return { ok: false, error: "invalid_spec" };
  }
  const units = parseBaseUnits(lots);
  if (units === null || units <= 0n) {
    return { ok: false, error: "invalid_amount" };
  }
  if (units % spec.amountPerContract !== 0n) {
    return { ok: false, error: "unsupported_increment" };
  }
  const contracts = units / spec.amountPerContract;
  if (contracts < spec.minContracts) {
    return { ok: false, error: "below_minimum" };
  }
  if ((contracts - spec.minContracts) % spec.incrementContracts !== 0n) {
    return { ok: false, error: "unsupported_increment" };
  }
  return {
    ok: true,
    lots: trimDecimal(lots),
    baseUnits: units.toString(),
    contracts: contracts.toString(),
    apiAmount: formatScaled(units, 6),
  };
}

function parseBaseUnits(lots: string): bigint | null {
  const text = lots.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) {
    return null;
  }
  const parts = text.split(".");
  const whole = parts[0] ?? "0";
  const fraction = parts[1] ?? "";
  if (fraction.length > 5 && /[1-9]/.test(fraction.slice(5))) {
    return null;
  }
  const padded = `${fraction}00000`.slice(0, 5);
  return BigInt(whole) * BASE_UNITS_PER_STANDARD_LOT + BigInt(padded);
}

function formatScaled(units: bigint, digits: number): string {
  const scale = 10n ** BigInt(digits);
  const whole = units / scale;
  const fraction = units % scale;
  if (fraction === 0n) {
    return whole.toString();
  }
  const padded = fraction.toString().padStart(digits, "0").replace(/0+$/, "");
  return `${whole.toString()}.${padded}`;
}

function trimDecimal(lots: string): string {
  const text = lots.trim();
  if (!text.includes(".")) {
    return text;
  }
  return text.replace(/0+$/, "").replace(/\.$/, "");
}
