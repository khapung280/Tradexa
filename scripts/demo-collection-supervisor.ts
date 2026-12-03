import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEMO_COLLECTION_OUTPUT_ROOT } from "../src/jforex/demoCollectionRun.ts";
import { schedulerAttention, SUPERVISOR_HOLD_NAME, windowsBalloonArguments } from "../src/jforex/demoCollectionSchedule.ts";
import { runDemoCollectionSupervisor, spawnDemoCollectionProcess } from "../src/jforex/demoCollectionSupervisor.ts";
import { DEFAULT_DEMO_CANDLE_STORE_PATH } from "../src/jforex/demoSignalPanel.ts";

/**
 * One DEMO supervisor process. A Windows scheduled task may start it at logon
 * and retry it after it exits. It will not start a second collector, fill a
 * candle gap, or enable orders.
 */
const USER_DEMO_KEYS = [
  "TRADEXA_DEMO_COLLECTION_AUTHORIZED",
  "TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED",
  "TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED",
  "JFOREX_DEMO_USERNAME",
  "JFOREX_DEMO_PASSWORD",
] as const;

const outputRoot = DEMO_COLLECTION_OUTPUT_ROOT;
const holdPath = join(outputRoot, SUPERVISOR_HOLD_NAME);
const storePath = process.env.TRADEXA_DEMO_CANDLE_STORE?.trim() || DEFAULT_DEMO_CANDLE_STORE_PATH;

if (process.argv.includes("--clear-hold") && existsSync(holdPath)) {
  unlinkSync(holdPath);
}
if (existsSync(holdPath)) {
  console.log(JSON.stringify({
    alert: "supervisor_hold_active",
    ordersEnabled: false,
    liveTradingEnabled: false,
    executionAvailable: false,
    epochsStitched: false,
  }));
  process.exit(0);
}

loadUserDemoEnvironment();
console.log(JSON.stringify({
  alert: "supervisor_task_start",
  ordersEnabled: false,
  liveTradingEnabled: false,
  executionAvailable: false,
  epochsStitched: false,
}));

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
  writeFileSync(holdPath, `${JSON.stringify({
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
  ordersEnabled: result.ordersEnabled,
  liveTradingEnabled: result.liveTradingEnabled,
  executionAvailable: false,
  epochsStitched: result.epochsStitched,
}));
process.exit(attention.exitCode);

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
