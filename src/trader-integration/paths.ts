import { join } from "node:path";

export type IntegrationPaths = {
  readonly workDir: string;
  readonly config: string;
  readonly entry: string;
  readonly plan: string;
  readonly timemachine: string;
  readonly orders: string;
  readonly prices: string;
  readonly portfolio: string;
  readonly broker: string;
  readonly risk: string;
  readonly integration: string;
};

export function integrationPaths(workDir: string, overrides: Partial<IntegrationPaths> = {}): IntegrationPaths {
  return {
    workDir,
    config: overrides.config ?? join(workDir, "config.json"),
    entry: overrides.entry ?? join(workDir, "entry.json"),
    plan: overrides.plan ?? join(workDir, "plan.json"),
    timemachine: overrides.timemachine ?? join(workDir, "timemachine.json"),
    orders: overrides.orders ?? join(workDir, "orders.json"),
    prices: overrides.prices ?? join(workDir, "prices.json"),
    portfolio: overrides.portfolio ?? join(workDir, "portfolio.json"),
    broker: overrides.broker ?? join(workDir, "state", "broker.json"),
    risk: overrides.risk ?? join(workDir, "state", "risk.json"),
    integration: overrides.integration ?? join(workDir, "integration.json"),
  };
}
