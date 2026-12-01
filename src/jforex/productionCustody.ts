import type { DemoAccount } from "./demoClient.js";
import type { LiveCandle } from "./liveCandles.js";

/**
 * Production custody exists only for a real adapter process started outside the test runner.
 * A fixture, a mock child, a copied object, or a test call cannot activate it.
 * It records process-observed DEMO callbacks. It is not a Dukascopy signature.
 */
const productionBrand = Symbol("tradexa.productionDemoCustody");
const productionCaps = new WeakSet<object>();
const issuedDuringTests = process.env.VITEST === "true";

class ProductionCap {}

export type ProductionCustody = {
  active: boolean;
  demoEngineVerified: boolean;
  account: DemoAccount | null;
  eurusd: { bid: number; ask: number; timestamp: number } | null;
  usdchf: { bid: number; ask: number; timestamp: number } | null;
  book: { filled: number | null; pending: number | null; observedAt: number | null; known: boolean } | null;
  hourly: LiveCandle[];
  fourHour: LiveCandle[];
};

export function issueProductionCustody(realAdapter: boolean): { token: object; custody: ProductionCustody } | null {
  if (issuedDuringTests || !realAdapter) {
    return null;
  }
  const cap = new ProductionCap();
  productionCaps.add(cap);
  const custody: ProductionCustody = {
    active: false,
    demoEngineVerified: false,
    account: null,
    eurusd: null,
    usdchf: null,
    book: null,
    hourly: [],
    fourHour: [],
  };
  const token = {};
  Reflect.set(token, productionBrand, cap);
  Reflect.set(token, "custody", custody);
  return { token, custody };
}

export function openProductionObservation(value: unknown): ProductionCustody | null {
  if (value === null || typeof value !== "object") {
    return null;
  }
  const cap = Reflect.get(value, productionBrand);
  const custody = Reflect.get(value, "custody") as ProductionCustody | undefined;
  if (!(cap instanceof ProductionCap) || !productionCaps.has(cap) || custody === undefined || custody.active !== true) {
    return null;
  }
  return custody;
}
