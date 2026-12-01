import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { acquireFetchLock, recordChildProcess } from "../../src/jforex/fetchIsolation.ts";
import { currentProcessIdentity, identifyProcess } from "../../src/jforex/processIdentity.ts";

const lockPath = process.argv[2];
const childPath = process.argv[3];
if (lockPath === undefined || childPath === undefined) {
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
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
  stdio: "ignore",
  detached: true,
  windowsHide: true,
});
if (child.pid === undefined) {
  process.exit(5);
}
const observed = identifyProcess(child.pid);
if (observed.state !== "alive") {
  process.exit(6);
}
const identity = { pid: child.pid, creationFileTime: observed.creationFileTime };
if (!recordChildProcess(lockPath, lock.token, identity)) {
  process.exit(7);
}
writeFileSync(childPath, `${JSON.stringify(identity)}\n`);
child.unref();
process.exit(0);
