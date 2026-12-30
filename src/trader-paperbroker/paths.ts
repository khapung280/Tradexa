import { join } from "node:path";
import { DEFAULT_PAPERBROKER_DIR } from "./types.js";

export type PaperBrokerPaths = {
  readonly dir: string;
  readonly config: string;
  readonly state: string;
  readonly orders: string;
  readonly risk: string;
  readonly plan: string;
};

export function paperBrokerPaths(input: {
  readonly dir?: string;
  readonly workDir?: string;
  readonly config?: string;
  readonly state?: string;
  readonly orders?: string;
  readonly risk?: string;
  readonly plan?: string;
} = {}): PaperBrokerPaths {
  const workDir = input.workDir ?? "trader";
  const dir = input.dir ?? (input.workDir !== undefined ? join(workDir, "paperbroker") : DEFAULT_PAPERBROKER_DIR);
  return {
    dir,
    config: input.config ?? join(dir, "config.json"),
    state: input.state ?? join(dir, "state.json"),
    orders: input.orders ?? join(workDir, "orders.json"),
    risk: input.risk ?? join(workDir, "state", "risk.json"),
    plan: input.plan ?? join(workDir, "plan.json"),
  };
}
