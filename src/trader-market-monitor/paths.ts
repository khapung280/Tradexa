import { join } from "node:path";
import { DEFAULT_MARKET_MONITOR_DIR } from "./types.js";

export type MarketMonitorPaths = {
  readonly workDir: string;
  readonly dir: string;
  readonly state: string;
  readonly lock: string;
  readonly stop: string;
  readonly config: string;
  readonly paperbrokerConfig: string;
  readonly paperbrokerState: string;
};

export function marketMonitorPaths(input: {
  readonly workDir?: string;
  readonly dir?: string;
  readonly state?: string;
  readonly lock?: string;
  readonly stop?: string;
} = {}): MarketMonitorPaths {
  const workDir = input.workDir ?? "trader";
  const dir = input.dir ?? (input.workDir !== undefined ? join(workDir, "marketmonitor") : DEFAULT_MARKET_MONITOR_DIR);
  return {
    workDir,
    dir,
    state: input.state ?? join(dir, "state.json"),
    lock: input.lock ?? join(dir, "lock.json"),
    stop: input.stop ?? join(dir, "stop.json"),
    config: join(workDir, "config.json"),
    paperbrokerConfig: join(workDir, "paperbroker", "config.json"),
    paperbrokerState: join(workDir, "paperbroker", "state.json"),
  };
}
