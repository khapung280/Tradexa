import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { validateQcSignal } from "../validation/validateSignal.ts";

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), "../contracts/fixtures");

function readFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURE_DIR, name), "utf8")) as unknown;
}

describe("tradexa.qc.signal.v1 fixtures", () => {
  it("accepts every valid fixture and keeps execution_authorized false", () => {
    const valid = readdirSync(FIXTURE_DIR).filter((name) => name.startsWith("valid-") && name.endsWith(".json"));
    expect(valid.length).toBeGreaterThanOrEqual(4);
    for (const name of valid) {
      const result = validateQcSignal(readFixture(name));
      expect(result.ok, name).toBe(true);
      if (result.ok) {
        expect(result.signal.execution_authorized).toBe(false);
        expect(result.signal.contract_version).toBe("tradexa.qc.signal.v1");
      }
    }
  });

  it("rejects every invalid fixture without repairing it", () => {
    const invalid = readdirSync(FIXTURE_DIR).filter((name) => name.startsWith("invalid-") && name.endsWith(".json"));
    expect(invalid.length).toBeGreaterThanOrEqual(8);
    for (const name of invalid) {
      const input = readFixture(name);
      const before = JSON.stringify(input);
      const result = validateQcSignal(input);
      expect(result.ok, name).toBe(false);
      expect(JSON.stringify(input)).toBe(before);
    }
  });
});

describe("tradexa.qc.signal.v1 rejection rules", () => {
  const valid = readFixture("valid-forex-buy.json") as Record<string, unknown>;

  it("rejects execution_authorized true, missing, or non-boolean", () => {
    expect(validateQcSignal({ ...valid, execution_authorized: true })).toMatchObject({
      ok: false,
      reasons: expect.arrayContaining(["execution_authorized_not_false"]),
    });
    const missing = { ...valid };
    delete missing.execution_authorized;
    expect(validateQcSignal(missing)).toMatchObject({
      ok: false,
      reasons: expect.arrayContaining(["missing_execution_authorized", "execution_authorized_not_false"]),
    });
    expect(validateQcSignal({ ...valid, execution_authorized: "false" })).toMatchObject({
      ok: false,
      reasons: expect.arrayContaining(["execution_authorized_not_false"]),
    });
  });

  it("rejects a mismatched stock timeframe and a missing data source", () => {
    expect(validateQcSignal(readFixture("invalid-stock-forex-timeframe.json"))).toMatchObject({
      ok: false,
      reasons: expect.arrayContaining(["timeframe_inconsistent_with_asset_class"]),
    });
    expect(validateQcSignal(readFixture("invalid-missing-data-source.json"))).toMatchObject({
      ok: false,
      reasons: expect.arrayContaining(["missing_data_source", "data_source_missing"]),
    });
  });

  it("rejects a data timestamp after the signal timestamp", () => {
    expect(validateQcSignal({
      ...valid,
      data_timestamp: "2026-12-18T15:00:00.000Z",
      signal_timestamp: "2026-12-18T14:00:00.000Z",
    })).toMatchObject({
      ok: false,
      reasons: expect.arrayContaining(["data_timestamp_after_signal_timestamp"]),
    });
  });

  it("does not invent or accept uncalibrated confidence", () => {
    const accepted = validateQcSignal(valid);
    expect(accepted.ok).toBe(true);
    if (accepted.ok) {
      expect("confidence" in accepted.signal).toBe(false);
    }
    expect(validateQcSignal(readFixture("invalid-uncalibrated-confidence.json"))).toMatchObject({
      ok: false,
      reasons: expect.arrayContaining(["confidence_not_calibrated"]),
    });
  });
});
