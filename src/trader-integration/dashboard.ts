import { bindSavedVerdicts } from "./verify.js";
import { integrationPaths } from "./paths.js";
import { readIntegrationDocument } from "./persist.js";
import { DEFAULT_INTEGRATION_PATH, DEFAULT_WORK_DIR, type IntegrationDocument } from "./types.js";

export type TraderIntegrationDashboard = {
  readonly result: IntegrationDocument | null;
  readonly bindingOk: boolean;
  readonly bindingReason: string | null;
  readonly error: string | null;
  readonly ordersEnabled: false;
  readonly executionAvailable: false;
  readonly liveTrading: false;
  readonly orderAuthorized: false;
  readonly note: string;
};

const NOTE = "Read-only pipeline status. A Risk PASS is not authorization. This page cannot approve, submit, or execute an order.";

export function loadTraderIntegrationDashboard(input: {
  readonly workDir?: string;
  readonly integrationPath?: string;
}): TraderIntegrationDashboard {
  const workDir = input.workDir ?? DEFAULT_WORK_DIR;
  const integrationPath = input.integrationPath ?? DEFAULT_INTEGRATION_PATH;
  try {
    const result = readIntegrationDocument(integrationPath);
    if (result === null) {
      return empty(`No integration assessment at ${integrationPath} yet.`);
    }
    const binding = bindSavedVerdicts(integrationPaths(result.workDir || workDir, { integration: integrationPath }), result);
    const stale = result.status === "passed" && !binding.ok;
    return {
      result: stale
        ? { ...result, status: "failed", reason: binding.reason }
        : result,
      bindingOk: binding.ok,
      bindingReason: binding.reason,
      error: stale ? binding.reason : null,
      ordersEnabled: false,
      executionAvailable: false,
      liveTrading: false,
      orderAuthorized: false,
      note: NOTE,
    };
  } catch (error) {
    return empty(error instanceof Error ? error.message : "trader-integration failed");
  }
}

function empty(error: string): TraderIntegrationDashboard {
  return {
    result: null,
    bindingOk: false,
    bindingReason: error,
    error,
    ordersEnabled: false,
    executionAvailable: false,
    liveTrading: false,
    orderAuthorized: false,
    note: NOTE,
  };
}
