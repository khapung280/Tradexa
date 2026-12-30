import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dashboardBindAddresses, dashboardBindAllowed, dashboardLocalhostOnly } from "../src/web/server.ts";
import { resolveCollectionProvider } from "../src/oanda/marketData.ts";

const LAPTOP = "203.0.113.10";

function env(flag?: string): NodeJS.ProcessEnv {
  return {
    TAILSCALE_BIND_IP: LAPTOP,
    ...(flag === undefined ? {} : { TRADEXA_DASHBOARD_LOCALHOST_ONLY: flag }),
  };
}

describe("dashboard localhost-only binding", () => {
  it("binds only localhost and ignores a configured Tailscale address", () => {
    const configured = env("true");
    expect(dashboardLocalhostOnly(configured)).toBe(true);
    expect(dashboardBindAddresses(configured)).toEqual(["127.0.0.1"]);
    expect(dashboardBindAllowed(LAPTOP, configured)).toBe(false);
    expect(dashboardBindAllowed("0.0.0.0", configured)).toBe(false);
    expect(dashboardBindAllowed("127.0.0.1", configured)).toBe(true);
    expect(configured.TAILSCALE_BIND_IP).toBe(LAPTOP);
  });

  it("keeps the normal bind list when the option is missing or not exactly true", () => {
    expect(dashboardBindAddresses(env())).toEqual(["127.0.0.1", LAPTOP]);
    expect(dashboardBindAllowed(LAPTOP, env())).toBe(true);
    for (const flag of ["TRUE", "1", "yes", " true", "true ", "true\n"]) {
      expect(dashboardLocalhostOnly(env(flag))).toBe(false);
      expect(dashboardBindAddresses(env(flag))).toEqual(["127.0.0.1", LAPTOP]);
    }
  });

  it("does not change provider flags or rewrite .env", () => {
    const before = readFileSync(".env");
    const configured = env("true");
    dashboardBindAddresses(configured);
    expect(readFileSync(".env").equals(before)).toBe(true);
    expect(createHash("sha256").update(before).digest("hex")).toBe(createHash("sha256").update(readFileSync(".env")).digest("hex"));
    expect(resolveCollectionProvider(configured).activeProvider).toBe("jforex");
    expect(resolveCollectionProvider(configured).ordersEnabled).toBe(false);
    expect(resolveCollectionProvider(configured).liveTradingEnabled).toBe(false);
    expect(resolveCollectionProvider(configured).cutover).toBe("not_approved");
  });
});
