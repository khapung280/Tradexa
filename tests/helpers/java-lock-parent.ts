import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { acquireFetchLock, recordChildProcess } from "../../src/jforex/fetchIsolation.ts";
import { currentProcessIdentity, durableJavaIdentity, terminateProcessTree } from "../../src/jforex/processIdentity.ts";

const lockPath = process.argv[2];
const reportPath = process.argv[3];
const javaExecutable = process.argv[4];
const classpath = process.argv[5];
const mode = process.argv[6];
const detached = process.argv[7] === "detached";
if (lockPath === undefined || reportPath === undefined || javaExecutable === undefined || classpath === undefined || (mode !== "record" && mode !== "norecord")) {
  process.exit(2);
}
const self = currentProcessIdentity();
if (self === null) {
  process.exit(3);
}
const lock = acquireFetchLock(lockPath, self);
if (!lock.ok) {
  process.exit(4);
}
const child = spawn(javaExecutable, ["-cp", classpath, "IdleProcess"], {
  stdio: "ignore",
  windowsHide: true,
  detached,
});
if (child.pid === undefined) {
  process.exit(5);
}
const identity = durableJavaIdentity(child.pid);
if (identity === null) {
  terminateProcessTree(child.pid);
  process.exit(6);
}
if (mode === "record" && !recordChildProcess(lockPath, lock.token, identity)) {
  terminateProcessTree(identity.pid);
  process.exit(7);
}
writeFileSync(reportPath, `${JSON.stringify({ ...identity, recorded: mode === "record" })}\n`);
child.unref();
process.exit(0);
