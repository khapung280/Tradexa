import { BASE_UNITS_PER_API_AMOUNT } from "./amount.js";

/**
 * What the installed API and the Dukascopy strategy wiki actually say.
 * getTradeAmountIncrement() still has no unit in API 2.13.99, so the sizing gate stays closed.
 */
export const AMOUNT_UNIT_FINDINGS = {
  apiAmountUnit: "millions",
  apiAmountEvidence: "IEngine.submitOrder parameter text in API 2.13.99, and the strategy wiki Order Amounts page",
  eurusdMinimumUnits: 1_000,
  eurusdMinimumApiAmount: "0.001",
  eurusdMinimumEvidence: "strategy wiki: EURUSD minimum is 1000 units, submitted as 0.001",
  documentedOrderIncrementUnits: 1,
  documentedOrderIncrementEvidence: "strategy wiki examples submit 1001 units as 0.001001 and 1234 units as 0.001234",
  platformSubUnitExample: "the wiki says 0.00123456789 becomes an order of 1235 units",
  minTradeAmountJavadocUnit: "contracts",
  tradeAmountIncrementJavadocUnit: "UNKNOWN",
  amountPerContractJavadocUnit: "UNKNOWN",
  maxTradeAmountJavadocUnit: "UNKNOWN",
  sizeIncrementUnknownRemains: true,
} as const;

export type EurusdUnitResult = {
  brokerAccepted: false;
  getterIncrementUnit: "UNKNOWN";
  units: string | null;
  apiAmount: string | null;
  onDocumentedUnitGrid: boolean;
  error: "invalid_amount" | "fractional_unit" | "below_documented_minimum" | null;
};

/** Converts an integer EURUSD unit count with the documented millions scale. It does not submit an order. */
export function describeEurusdUnits(unitsText: string): EurusdUnitResult {
  const text = unitsText.trim();
  const rejected = (error: EurusdUnitResult["error"]): EurusdUnitResult => ({
    brokerAccepted: false,
    getterIncrementUnit: "UNKNOWN",
    units: null,
    apiAmount: null,
    onDocumentedUnitGrid: false,
    error,
  });
  if (text.includes(".")) {
    return rejected("fractional_unit");
  }
  if (!/^\d+$/.test(text)) {
    return rejected("invalid_amount");
  }
  const units = BigInt(text);
  if (units <= 0n) {
    return rejected("invalid_amount");
  }
  if (units < BigInt(AMOUNT_UNIT_FINDINGS.eurusdMinimumUnits)) {
    return rejected("below_documented_minimum");
  }
  return {
    brokerAccepted: false,
    getterIncrementUnit: "UNKNOWN",
    units: units.toString(),
    apiAmount: formatMillions(units),
    onDocumentedUnitGrid: true,
    error: null,
  };
}

function formatMillions(units: bigint): string {
  const scale = BASE_UNITS_PER_API_AMOUNT;
  const whole = units / scale;
  const fraction = units % scale;
  if (fraction === 0n) {
    return whole.toString();
  }
  return `${whole.toString()}.${fraction.toString().padStart(6, "0").replace(/0+$/, "")}`;
}
