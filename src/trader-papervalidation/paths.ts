import { join } from "node:path";
import { DEFAULT_PAPERVALIDATION_DIR } from "./types.js";

export type PaperValidationPaths = {
  readonly workDir: string;
  readonly dir: string;
  readonly state: string;
  readonly paperbrokerConfig: string;
  readonly paperbrokerState: string;
  readonly config: string;
  readonly orders: string;
  readonly risk: string;
  readonly plan: string;
  readonly integration: string;
};

export function paperValidationPaths(input: {
  readonly workDir?: string;
  readonly dir?: string;
  readonly state?: string;
  readonly paperbrokerConfig?: string;
  readonly paperbrokerState?: string;
} = {}): PaperValidationPaths {
  const workDir = input.workDir ?? "trader";
  const dir = input.dir ?? (input.workDir !== undefined ? join(workDir, "papervalidation") : DEFAULT_PAPERVALIDATION_DIR);
  return {
    workDir,
    dir,
    state: input.state ?? join(dir, "state.json"),
    paperbrokerConfig: input.paperbrokerConfig ?? join(workDir, "paperbroker", "config.json"),
    paperbrokerState: input.paperbrokerState ?? join(workDir, "paperbroker", "state.json"),
    config: join(workDir, "config.json"),
    orders: join(workDir, "orders.json"),
    risk: join(workDir, "state", "risk.json"),
    plan: join(workDir, "plan.json"),
    integration: join(workDir, "integration.json"),
  };
}
