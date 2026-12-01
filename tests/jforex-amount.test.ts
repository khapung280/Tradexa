import { describe, expect, it } from "vitest";
import { convertLotText, convertLots, EURUSD_SDK_DEFAULT_SPEC } from "../src/jforex/amount.ts";

const spec = EURUSD_SDK_DEFAULT_SPEC;

describe("JForex amount conversion", () => {
  it("converts 0.01, 0.1, and 1 standard lot without a 10x or 100x shift", () => {
    expect(convertLots(0.01, spec)).toEqual({
      ok: true,
      lots: "0.01",
      baseUnits: "1000",
      contracts: "1000",
      apiAmount: "0.001",
    });
    expect(convertLots(0.1, spec)).toEqual({
      ok: true,
      lots: "0.1",
      baseUnits: "10000",
      contracts: "10000",
      apiAmount: "0.01",
    });
    expect(convertLots(1, spec)).toEqual({
      ok: true,
      lots: "1",
      baseUnits: "100000",
      contracts: "100000",
      apiAmount: "0.1",
    });
    const small = convertLots(0.01, spec);
    const tenth = convertLots(0.1, spec);
    const full = convertLots(1, spec);
    if (!small.ok || !tenth.ok || !full.ok) {
      throw new Error("expected conversions to succeed");
    }
    expect(small.apiAmount).not.toBe("0.01");
    expect(small.apiAmount).not.toBe("0.1");
    expect(small.baseUnits).not.toBe("10000");
    expect(small.baseUnits).not.toBe("100000");
    expect(tenth.apiAmount).not.toBe("0.1");
    expect(tenth.apiAmount).not.toBe("1");
    expect(full.apiAmount).not.toBe("1");
    expect(full.apiAmount).not.toBe("10");
  });

  it("rejects amounts below the minimum and amounts off the increment", () => {
    expect(convertLots(0.001, spec)).toEqual({ ok: false, error: "below_minimum" });
    expect(convertLotText("0.015", { ...spec, incrementContracts: 1_000n })).toEqual({
      ok: false,
      error: "unsupported_increment",
    });
    expect(convertLotText("0.0100001", spec)).toEqual({ ok: false, error: "invalid_amount" });
  });

  it("rejects NaN, Infinity, zero, and negative amounts", () => {
    expect(convertLots(Number.NaN, spec).error).toBe("invalid_amount");
    expect(convertLots(Number.POSITIVE_INFINITY, spec).error).toBe("invalid_amount");
    expect(convertLots(Number.NEGATIVE_INFINITY, spec).error).toBe("invalid_amount");
    expect(convertLots(0, spec).error).toBe("invalid_amount");
    expect(convertLots(-0.01, spec).error).toBe("invalid_amount");
    expect(convertLotText("-0.01", spec).error).toBe("invalid_amount");
  });
});
