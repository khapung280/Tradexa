import { join } from "node:path";
import { DEFAULT_PAPERSIM_DIR } from "./types.js";

export type PaperSimPaths = {
  readonly dir: string;
  readonly config: string;
  readonly state: string;
  readonly orders: string;
  readonly risk: string;
  readonly plan: string;
};

export function paperSimPaths(input: {
  readonly dir?: string;
  readonly workDir?: string;
  readonly config?: string;
  readonly state?: string;
  readonly orders?: string;
  readonly risk?: string;
  readonly plan?: string;
} = {}): PaperSimPaths {
  const workDir = input.workDir ?? "trader";
  const dir = input.dir ?? (input.workDir !== undefined ? join(workDir, "papersim") : DEFAULT_PAPERSIM_DIR);
  return {
    dir,
    config: input.config ?? join(dir, "config.json"),
    state: input.state ?? join(dir, "state.json"),
    orders: input.orders ?? join(workDir, "orders.json"),
    risk: input.risk ?? join(workDir, "state", "risk.json"),
    plan: input.plan ?? join(workDir, "plan.json"),
  };
}
