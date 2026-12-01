import { writeFileSync } from "node:fs";
import { acquireFetchLock } from "../../src/jforex/fetchIsolation.ts";
import { currentProcessIdentity } from "../../src/jforex/processIdentity.ts";

const lockPath = process.argv[2];
const resultPath = process.argv[3];
if (lockPath === undefined || resultPath === undefined) {
  process.exit(2);
}
const self = currentProcessIdentity();
if (self === null) {
  writeFileSync(resultPath, `${JSON.stringify({ ok: false, reason: "runner_identity_unverified" })}\n`);
  process.exit(0);
}
const result = acquireFetchLock(lockPath, self);
writeFileSync(resultPath, `${JSON.stringify(result)}\n`);
