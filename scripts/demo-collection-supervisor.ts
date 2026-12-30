import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEMO_COLLECTION_OUTPUT_ROOT } from "../src/jforex/demoCollectionRun.ts";
import { schedulerAttention, SUPERVISOR_HOLD_NAME, windowsBalloonArguments } from "../src/jforex/demoCollectionSchedule.ts";
import { identifyProcess } from "../src/jforex/processIdentity.ts";
import { runRecoveryCommand, type OwnedChild } from "../src/jforex/recoveryGate.ts";
import { queryCollectorSightings, runDemoCollectionSupervisor, spawnDemoCollectionProcess } from "../src/jforex/demoCollectionSupervisor.ts";
import { DEFAULT_DEMO_CANDLE_STORE_PATH } from "../src/jforex/demoSignalPanel.ts";

/**
 * One DEMO supervisor process. A Windows scheduled task may start it at logon
 * and retry it after it exits. It will not start a second collector, fill a
 * candle gap, or enable orders.
 *
 * --clear-hold and --clear-hold-only ask the recovery gate to copy the hold,
 * verify that copy, remove the hold, and exit without starting a session.
 * A run with no flag is the scheduled entry and does not start a collector.
 */
const USER_DEMO_KEYS = [
  "TRADEXA_DEMO_COLLECTION_AUTHORIZED",
  "TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED",
  "TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED",
  "JFOREX_DEMO_USERNAME",
  "JFOREX_DEMO_PASSWORD",
] as const;

const outputRoot = DEMO_COLLECTION_OUTPUT_ROOT;
const storePath = process.env.TRADEXA_DEMO_CANDLE_STORE?.trim() || DEFAULT_DEMO_CANDLE_STORE_PATH;
const scriptPath = fileURLToPath(import.meta.url);
const tsxPath = join(dirname(scriptPath), "..", "node_modules", "tsx", "dist", "cli.mjs");

const report = await runRecoveryCommand(process.argv.slice(2), {
  outputRoot,
  nowMs: Date.now(),
  selfPid: process.pid,
  parentPid: process.argv.includes("--owned-session") ? process.ppid : process.pid,
  processes: queryCollectorSightings,
  identify: identifyProcess,
}, {
  readNonce: readHiddenNonce,
  interactive: process.stdout.isTTY === true && process.stderr.isTTY === true,
  spawnOwned: () => spawnOwnedSession(),
  runOwnedSession: async () => {
    loadUserDemoEnvironment();
    const result = await runDemoCollectionSupervisor({
      outputRoot,
      storePath,
      env: process.env,
      cwd: process.cwd(),
      spawn: spawnDemoCollectionProcess,
      handleSignals: true,
    });
    const attention = schedulerAttention(result.alert);
    if (attention.hold) {
      mkdirSync(outputRoot, { recursive: true });
      writeFileSync(join(outputRoot, SUPERVISOR_HOLD_NAME), `${JSON.stringify({
        alert: result.alert,
        ordersEnabled: false,
        liveTradingEnabled: false,
        executionAvailable: false,
        epochsStitched: false,
      })}\n`);
    }
    if (attention.notify && attention.message !== null) {
      notify(attention.message);
    }
    console.log(JSON.stringify({
      alert: result.alert,
      exitCode: attention.exitCode,
      restarts: result.restarts,
      ordersEnabled: false,
      liveTradingEnabled: false,
      executionAvailable: false,
      epochsStitched: false,
    }));
    return attention.exitCode;
  },
});
if (report.nonce !== undefined && process.stdout.isTTY === true && process.stderr.isTTY === true) {
  process.stderr.write(`${report.nonce}\n`);
}
const { nonce: _nonce, ...status } = report;
console.log(JSON.stringify(status));
process.exit(report.exitCode);

function loadUserDemoEnvironment(): void {
  if (process.platform !== "win32") {
    return;
  }
  for (const key of USER_DEMO_KEYS) {
    const value = readUserEnvironment(key);
    if (value.length > 0) {
      process.env[key] = value;
    }
  }
}

function readUserEnvironment(key: string): string {
  try {
    return execFileSync("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `[Environment]::GetEnvironmentVariable('${key}','User')`,
    ], { encoding: "utf8", windowsHide: true, timeout: 20_000 }).trim();
  } catch {
    return "";
  }
}

function notify(message: string): void {
  const args = windowsBalloonArguments(message);
  if (args === null || process.platform !== "win32") {
    return;
  }
  const child = spawn("powershell.exe", args, { windowsHide: true, stdio: "ignore", detached: true });
  child.unref();
}

function spawnOwnedSession(): OwnedChild {
  const child = spawn(process.execPath, [tsxPath, scriptPath, "--owned-session"], {
    cwd: process.cwd(),
    env: process.env,
    windowsHide: true,
    stdio: "inherit",
  });
  return {
    pid: child.pid ?? 0,
    hasExited: () => child.exitCode !== null || child.signalCode !== null || child.pid === undefined,
  };
}

function readHiddenNonce(): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      const chunks: Buffer[] = [];
      process.stdin.on("data", (chunk: Buffer | string) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8").trim()));
      process.stdin.on("error", () => reject(new Error("nonce_unreadable")));
      return;
    }
    process.stdin.setRawMode(true);
    process.stdin.setEncoding("utf8");
    process.stdout.write("Manual authorization nonce: ");
    let value = "";
    const onData = (key: string): void => {
      if (key === "\u0003") {
        process.stdin.setRawMode(false);
        process.stdin.off("data", onData);
        reject(new Error("nonce_cancelled"));
        return;
      }
      if (key === "\r" || key === "\n") {
        process.stdin.setRawMode(false);
        process.stdin.off("data", onData);
        process.stdin.pause();
        process.stdout.write("\n");
        resolve(value);
        return;
      }
      if (key === "\u0008" || key === "\u007f") {
        value = value.slice(0, -1);
        return;
      }
      value += key;
    };
    process.stdin.on("data", onData);
  });
}
