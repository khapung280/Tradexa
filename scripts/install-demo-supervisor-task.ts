import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildSupervisorTaskXml, futureLocalBoundary, SUPERVISOR_TASK_NAME } from "../src/jforex/demoCollectionSchedule.ts";

/**
 * Registers the logon task. It does not run the task and does not start a collector.
 */
const root = process.cwd();
const nodePath = "C:\\Program Files\\nodejs\\node.exe";
const requiredPaths = [
  nodePath,
  join(root, "node_modules", "tsx", "dist", "cli.mjs"),
  join(root, "scripts", "demo-collection-supervisor.ts"),
  join(root, "scripts", "run-demo-supervisor.cmd"),
];
for (const path of requiredPaths) {
  if (!existsSync(path)) {
    console.log(JSON.stringify({ alert: "installer_path_missing", path, ordersEnabled: false }));
    process.exit(2);
  }
}

const requiredSettings = [
  "TRADEXA_JFOREX_DEMO_READ_ONLY_ENABLED",
  "TRADEXA_JFOREX_DEMO_ACCOUNT_CONFIRMED",
  "JFOREX_DEMO_USERNAME",
  "JFOREX_DEMO_PASSWORD",
] as const;
for (const key of requiredSettings) {
  const value = userEnvironment(key);
  const flag = key.startsWith("TRADEXA_JFOREX_DEMO_");
  if (value.length === 0 || (flag && value !== "true")) {
    console.log(JSON.stringify({ alert: "installer_demo_setting_missing", name: key, ordersEnabled: false }));
    process.exit(2);
  }
}
if (userEnvironment("TRADEXA_DEMO_COLLECTION_AUTHORIZED") !== "true") {
  execFileSync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "[Environment]::SetEnvironmentVariable('TRADEXA_DEMO_COLLECTION_AUTHORIZED','true','User')",
  ], { windowsHide: true });
  if (userEnvironment("TRADEXA_DEMO_COLLECTION_AUTHORIZED") !== "true") {
    console.log(JSON.stringify({ alert: "installer_authorization_not_saved", ordersEnabled: false }));
    process.exit(2);
  }
}

const userId = execFileSync("powershell.exe", [
  "-NoProfile",
  "-NonInteractive",
  "-Command",
  "[System.Security.Principal.WindowsIdentity]::GetCurrent().Name",
], { encoding: "utf8", windowsHide: true }).trim();
const startBoundaryLocal = futureLocalBoundary(Date.now(), 15 * 60 * 1000);
const xml = buildSupervisorTaskXml({
  userId,
  launcherPath: join(root, "scripts", "run-demo-supervisor.cmd"),
  workingDirectory: root,
  startBoundaryLocal,
});
const xmlDirectory = join(root, "scripts", "windows");
mkdirSync(xmlDirectory, { recursive: true });
const xmlPath = join(xmlDirectory, `${SUPERVISOR_TASK_NAME}.xml`);
writeFileSync(xmlPath, Buffer.from(`\uFEFF${xml}`, "utf16le"));

execFileSync("schtasks.exe", ["/create", "/tn", SUPERVISOR_TASK_NAME, "/xml", xmlPath, "/f"], {
  encoding: "utf8",
  windowsHide: true,
});

const queried = execFileSync("schtasks.exe", ["/query", "/tn", SUPERVISOR_TASK_NAME, "/xml"], {
  encoding: "utf16le",
  windowsHide: true,
});
const list = execFileSync("schtasks.exe", ["/query", "/tn", SUPERVISOR_TASK_NAME, "/fo", "LIST", "/v"], {
  encoding: "utf8",
  windowsHide: true,
});
const status = /Status:\s+(.+)/i.exec(list)?.[1]?.trim() ?? "unknown";
const taskUser = /Run As User:\s+(.+)/i.exec(list)?.[1]?.trim() ?? "unknown";
console.log(JSON.stringify({
  alert: "supervisor_task_registered",
  task: SUPERVISOR_TASK_NAME,
  status,
  taskUser,
  userId,
  startBoundaryLocal,
  enabled: queried.includes("<Enabled>true</Enabled>"),
  ignoreNew: queried.includes("IgnoreNew"),
  interactive: queried.includes("InteractiveToken"),
  retry: queried.includes("PT5M"),
  logonDelay: queried.includes("PT1M"),
  unlimitedRuntime: queried.includes("PT0S"),
  onDemand: queried.includes("<AllowStartOnDemand>false</AllowStartOnDemand>"),
  ordersEnabled: false,
  taskStarted: status.toLowerCase() === "running",
}));

function userEnvironment(key: string): string {
  return execFileSync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `[Environment]::GetEnvironmentVariable('${key}','User')`,
  ], { encoding: "utf8", windowsHide: true }).trim();
}
