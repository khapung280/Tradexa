import { describe, expect, it } from "vitest";
import { createJforexDemoClient } from "../src/jforex/demoClient.js";
import {
  assessDemoConfiguration,
  canAttemptLogin,
  childEnvironment,
  configurationCode,
  isExecutionOp,
  readOnlyLoginEnvironment,
} from "../src/jforex/demoProtocol.js";

const DEMO_PASSWORD = "dedicated-fixture-password";
const LEGACY_PASSWORD = "legacy-fixture-password";
const LIVE_PASSWORD = "live-fixture-password";

function readyEnv(): NodeJS.ProcessEnv {
  return {
    JFOREX_DEMO_USERNAME: "demo-fixture-user",
    JFOREX_DEMO_PASSWORD: DEMO_PASSWORD,
    TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
    TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
  };
}

function expectClosed(env: NodeJS.ProcessEnv, missing: string[]): void {
  const status = assessDemoConfiguration(env);
  expect(status.configurationReady).toBe(false);
  expect(status.brokerVerified).toBe(false);
  expect(status.executionEnabled).toBe(false);
  expect(status.legacyCredentialFallbackDisabled).toBe(true);
  expect(status.missing).toEqual(missing);
  expect(canAttemptLogin(env)).toBe(false);
  const encoded = JSON.stringify(status);
  expect(encoded).not.toContain(DEMO_PASSWORD);
  expect(encoded).not.toContain(LEGACY_PASSWORD);
  expect(encoded).not.toContain(LIVE_PASSWORD);
}

describe("DEMO account configuration preflight", () => {
  it("fails closed when every dedicated setting is absent", () => {
    expectClosed({}, [
      "JFOREX_DEMO_USERNAME",
      "JFOREX_DEMO_PASSWORD",
      "TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED",
      "TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED",
    ]);
    expect(configurationCode({})).toBe("authorization_disabled");
  });

  it("fails closed when the username or password is missing or blank", () => {
    const flags = {
      TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
      TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
    };
    expectClosed({ ...flags, JFOREX_DEMO_PASSWORD: DEMO_PASSWORD }, ["JFOREX_DEMO_USERNAME"]);
    expectClosed({ ...flags, JFOREX_DEMO_USERNAME: "demo-fixture-user" }, ["JFOREX_DEMO_PASSWORD"]);
    expectClosed({ ...flags, JFOREX_DEMO_USERNAME: "   ", JFOREX_DEMO_PASSWORD: "   " }, [
      "JFOREX_DEMO_USERNAME",
      "JFOREX_DEMO_PASSWORD",
    ]);
    expect(configurationCode({ ...flags, JFOREX_DEMO_PASSWORD: DEMO_PASSWORD })).toBe("credentials_missing");
  });

  it("accepts only the exact true flag and treats other values as disabled", () => {
    const credentials = {
      JFOREX_DEMO_USERNAME: "demo-fixture-user",
      JFOREX_DEMO_PASSWORD: DEMO_PASSWORD,
    };
    expectClosed(credentials, [
      "TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED",
      "TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED",
    ]);
    expectClosed({
      ...credentials,
      TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "false",
      TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "true",
    }, ["TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED"]);
    expectClosed({
      ...credentials,
      TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: "true",
      TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: "false",
    }, ["TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED"]);
    for (const value of ["TRUE", "True", "1", "yes", " true "]) {
      expect(assessDemoConfiguration({
        ...readyEnv(),
        TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED: value,
      }).readOnlyModeEnabled).toBe(false);
      expect(assessDemoConfiguration({
        ...readyEnv(),
        TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED: value,
      }).operatorConfirmationPresent).toBe(false);
    }
  });

  it("does not use legacy or LIVE credentials as a DEMO fallback", () => {
    const parent = {
      JFOREX_USERNAME: "legacy-fixture-user",
      JFOREX_PASSWORD: LEGACY_PASSWORD,
      JFOREX_LIVE_USERNAME: "live-fixture-user",
      JFOREX_LIVE_PASSWORD: LIVE_PASSWORD,
    };
    expectClosed(parent, [
      "JFOREX_DEMO_USERNAME",
      "JFOREX_DEMO_PASSWORD",
      "TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED",
      "TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED",
    ]);
    const isolated = readOnlyLoginEnvironment(parent);
    expect(parent.JFOREX_USERNAME).toBe("legacy-fixture-user");
    expect(isolated.JFOREX_DEMO_USERNAME).toBeUndefined();
    expect(isolated.JFOREX_DEMO_PASSWORD).toBeUndefined();
    expect(isolated.JFOREX_USERNAME).toBeUndefined();
    expect(isolated.JFOREX_PASSWORD).toBeUndefined();
    expect(isolated.JFOREX_LIVE_USERNAME).toBeUndefined();
    expect(isolated.JFOREX_LIVE_PASSWORD).toBeUndefined();
    const child = childEnvironment(parent);
    expect(child.JFOREX_USERNAME).toBeUndefined();
    expect(child.JFOREX_PASSWORD).toBeUndefined();
    expect(child.JFOREX_LIVE_PASSWORD).toBeUndefined();
    expect(child.JFOREX_DEMO_USERNAME).toBeUndefined();
    expect(JSON.stringify(child)).not.toContain(LEGACY_PASSWORD);
    expect(JSON.stringify(child)).not.toContain(LIVE_PASSWORD);
  });

  it("reports configuration ready without becoming broker-verified or execution-enabled", () => {
    const status = assessDemoConfiguration(readyEnv());
    expect(status).toEqual({
      demoCredentialsConfigured: true,
      readOnlyModeEnabled: true,
      operatorConfirmationPresent: true,
      legacyCredentialFallbackDisabled: true,
      configurationReady: true,
      brokerVerified: false,
      executionEnabled: false,
      missing: [],
    });
    expect(canAttemptLogin(readyEnv())).toBe(true);
    expect(configurationCode(readyEnv())).toBe("ready");
    expect(JSON.stringify(status)).not.toContain(DEMO_PASSWORD);
    expect(isExecutionOp("submitOrder")).toBe(true);
    expect(status.executionEnabled).toBe(false);
  });

  it("does not spawn a process while checking configuration or starting without authorization", async () => {
    let spawned = 0;
    const spawnProcess = (): never => {
      spawned += 1;
      throw new Error("spawn must not run");
    };
    createJforexDemoClient({ env: readyEnv(), spawnProcess });
    expect(spawned).toBe(0);
    const blocked = createJforexDemoClient({
      env: { JFOREX_USERNAME: "legacy-fixture-user", JFOREX_PASSWORD: LEGACY_PASSWORD },
      spawnProcess,
    });
    await expect(blocked.start()).resolves.toMatchObject({ ok: false, code: "authorization_disabled" });
    expect(spawned).toBe(0);
  });
});
