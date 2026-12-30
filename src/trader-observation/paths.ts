import { join } from "node:path";
import { DEFAULT_OBSERVATION_DIR } from "./types.js";

export type ObservationPaths = {
  readonly workDir: string;
  readonly dir: string;
  readonly state: string;
  readonly history: string;
  readonly events: string;
  readonly index: string;
};

export function observationPaths(input: {
  readonly workDir?: string;
  readonly dir?: string;
} = {}): ObservationPaths {
  const workDir = input.workDir ?? "trader";
  const dir = input.dir ?? (input.workDir !== undefined ? join(workDir, "observation") : DEFAULT_OBSERVATION_DIR);
  return {
    workDir,
    dir,
    state: join(dir, "state.json"),
    history: join(dir, "history.jsonl"),
    events: join(dir, "events.jsonl"),
    index: join(dir, "index.json"),
  };
}
