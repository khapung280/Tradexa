import { join } from "node:path";
import { DEFAULT_PAPERREADINESS_DIR } from "./types.js";

export type PaperReadinessPaths = {
  readonly workDir: string;
  readonly dir: string;
  readonly state: string;
  readonly paperbrokerConfig: string;
  readonly paperbrokerState: string;
  readonly papervalidationState: string;
  readonly config: string;
};

export function paperReadinessPaths(input: {
  readonly workDir?: string;
  readonly dir?: string;
  readonly state?: string;
  readonly paperbrokerConfig?: string;
  readonly paperbrokerState?: string;
  readonly papervalidationState?: string;
} = {}): PaperReadinessPaths {
  const workDir = input.workDir ?? "trader";
  const dir = input.dir ?? (input.workDir !== undefined ? join(workDir, "paperreadiness") : DEFAULT_PAPERREADINESS_DIR);
  return {
    workDir,
    dir,
    state: input.state ?? join(dir, "state.json"),
    paperbrokerConfig: input.paperbrokerConfig ?? join(workDir, "paperbroker", "config.json"),
    paperbrokerState: input.paperbrokerState ?? join(workDir, "paperbroker", "state.json"),
    papervalidationState: input.papervalidationState ?? join(workDir, "papervalidation", "state.json"),
    config: join(workDir, "config.json"),
  };
}
