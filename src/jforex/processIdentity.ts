import { execFileSync, spawn, spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { isAbsolute, join } from "node:path";

/** Windows process creation time, as the decimal FILETIME string from the OS. */
export type ProcessIdentity = {
  pid: number;
  creationFileTime: string;
};

export type ProcessObservation =
  | { state: "alive"; creationFileTime: string }
  | { state: "dead" }
  | { state: "unknown" };

const FILETIME = /^\d{10,20}$/;
let currentIdentity: ProcessIdentity | null | undefined;

/**
 * Reads the Windows process creation time. A live PID with a different
 * creation time is a reused PID, so the recorded process is gone.
 * Any lookup failure is unknown and must be treated as fail-closed.
 */
export function identifyProcess(pid: number): ProcessObservation {
  if (!Number.isInteger(pid) || pid <= 0) {
    return { state: "unknown" };
  }
  if (process.platform !== "win32") {
    return { state: "unknown" };
  }
  try {
    const output = execFileSync("powershell.exe", identityCommand(pid), {
      encoding: "utf8",
      windowsHide: true,
      timeout: 20_000,
    });
    return readObservation(output);
  } catch {
    return { state: "unknown" };
  }
}

/**
 * The same lookup as identifyProcess, without blocking the event loop and
 * never longer than timeoutMs. At the timeout the lookup process is killed
 * and the answer is unknown, which callers must treat as fail-closed.
 */
export function identifyProcessWithin(pid: number, timeoutMs: number): Promise<ProcessObservation> {
  if (!Number.isInteger(pid) || pid <= 0 || process.platform !== "win32" || !(timeoutMs > 0)) {
    return Promise.resolve({ state: "unknown" });
  }
  return runWithin("powershell.exe", identityCommand(pid), timeoutMs).then((result) => (
    result === null || result.status !== 0 ? { state: "unknown" } : readObservation(result.stdout)
  ));
}

function identityCommand(pid: number): string[] {
  return [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `$ErrorActionPreference = 'SilentlyContinue'; $p = Get-Process -Id ${pid}; if ($null -eq $p) { 'DEAD' } else { [string]$p.StartTime.ToFileTimeUtc() }`,
  ];
}

function readObservation(output: string): ProcessObservation {
  const text = output.trim();
  if (text === "DEAD") {
    return { state: "dead" };
  }
  if (!FILETIME.test(text)) {
    return { state: "unknown" };
  }
  return { state: "alive", creationFileTime: text };
}

/** Runs a command and resolves with null if it fails to start or is still running at timeoutMs. */
function runWithin(file: string, args: string[], timeoutMs: number): Promise<{ status: number | null; stdout: string } | null> {
  return new Promise((done) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (value: { status: number | null; stdout: string } | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      done(value);
    };
    try {
      const child = spawn(file, args, { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
      let stdout = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.once("error", () => finish(null));
      child.once("close", (status) => finish({ status, stdout }));
      timer = setTimeout(() => {
        child.kill();
        finish(null);
      }, timeoutMs);
    } catch {
      finish(null);
    }
  });
}

export function currentProcessIdentity(): ProcessIdentity | null {
  if (currentIdentity !== undefined) {
    return currentIdentity;
  }
  const observed = identifyProcess(process.pid);
  currentIdentity = observed.state === "alive"
    ? { pid: process.pid, creationFileTime: observed.creationFileTime }
    : null;
  return currentIdentity;
}

/**
 * Accepts only an existing `<java.home>\bin\java.exe` file.
 * A bare command name, a missing file, or anything under a `javapath`
 * folder is refused, so a caller can never be handed the PATH shim.
 */
export function verifiedJdkExecutable(candidate: string | null | undefined): string | null {
  if (typeof candidate !== "string" || !isAbsolute(candidate)) {
    return null;
  }
  const segments = candidate.toLowerCase().split(/[\\/]+/);
  if (segments.at(-1) !== "java.exe" || segments.at(-2) !== "bin" || segments.includes("javapath")) {
    return null;
  }
  try {
    return statSync(candidate).isFile() ? candidate : null;
  } catch {
    return null;
  }
}

/**
 * PATH `java` on this machine is the Oracle javapath shim. That process starts
 * the real JDK JVM as a child and can exit while the JVM keeps running.
 * The fetch runner and the DEMO adapter must spawn java.home's java.exe,
 * which is this path. PATH `java` is only asked where its java.home is.
 * A failed lookup returns null so the caller does not spawn the shim.
 */
export function resolveJavaExecutable(): string | null {
  if (process.platform !== "win32") {
    return null;
  }
  try {
    const result = spawnSync("java", ["-XshowSettings:properties", "-version"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 20_000,
    });
    const text = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
    const match = /^[ \t]*java\.home[ \t]*=[ \t]*(.+)$/m.exec(text);
    const home = match?.[1]?.trim();
    if (home === undefined || home.length === 0) {
      return null;
    }
    return verifiedJdkExecutable(join(home, "bin", "java.exe"));
  } catch {
    return null;
  }
}

/**
 * Identity of the JVM that can outlive a launcher.
 * One java.exe child is that JVM. No java.exe child means the spawned
 * process itself is the JVM. A failed or ambiguous lookup is null, and the
 * caller must leave the lock non-reclaimable instead of recording the launcher.
 */
export function durableJavaIdentity(spawnedPid: number): ProcessIdentity | null {
  if (!Number.isInteger(spawnedPid) || spawnedPid <= 0 || process.platform !== "win32") {
    return null;
  }
  const childPid = javaChildPid(spawnedPid);
  if (childPid === "unknown") {
    return null;
  }
  const observed = identifyProcess(childPid === "none" ? spawnedPid : childPid);
  if (observed.state !== "alive") {
    return null;
  }
  return { pid: childPid === "none" ? spawnedPid : childPid, creationFileTime: observed.creationFileTime };
}

function javaChildPid(parentPid: number): number | "none" | "unknown" {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const looked = queryJavaChild(parentPid);
    if (looked === "unknown") {
      return "unknown";
    }
    if (typeof looked === "number") {
      return looked;
    }
    if (attempt < 2) {
      spawnSync("powershell.exe", ["-NoProfile", "-Command", "Start-Sleep -Milliseconds 150"], { windowsHide: true });
    }
  }
  return "none";
}

function queryJavaChild(parentPid: number): number | "none" | "unknown" {
  try {
    const output = execFileSync("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `$ErrorActionPreference = 'SilentlyContinue'; $ids = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = ${parentPid}" | Where-Object { $_.Name -eq 'java.exe' } | Select-Object -ExpandProperty ProcessId); if ($ids.Count -eq 0) { 'NONE' } elseif ($ids.Count -eq 1) { [string]$ids[0] } else { 'MANY' }`,
    ], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 20_000,
    });
    const text = output.trim();
    if (text === "NONE") {
      return "none";
    }
    if (!/^\d+$/.test(text)) {
      return "unknown";
    }
    const pid = Number(text);
    return Number.isSafeInteger(pid) ? pid : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Force-kills a Windows process and the processes it started.
 * Callers must already have matched the PID to the recorded creation time.
 * taskkill's exit status is not proof that the process has exited.
 */
export function terminateProcessTree(pid: number): { invoked: boolean; status: number | null } {
  if (!Number.isInteger(pid) || pid <= 0 || process.platform !== "win32") {
    return { invoked: false, status: null };
  }
  const result = spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
    windowsHide: true,
    encoding: "utf8",
    timeout: 20_000,
  });
  return { invoked: true, status: result.status };
}

/**
 * The same tree kill as terminateProcessTree, without blocking the event loop
 * and never longer than timeoutMs. The same rule applies: match the creation
 * time first, and do not read the status as proof of exit.
 */
export function terminateProcessTreeWithin(pid: number, timeoutMs: number): Promise<{ invoked: boolean; status: number | null }> {
  if (!Number.isInteger(pid) || pid <= 0 || process.platform !== "win32" || !(timeoutMs > 0)) {
    return Promise.resolve({ invoked: false, status: null });
  }
  return runWithin("taskkill.exe", ["/PID", String(pid), "/T", "/F"], timeoutMs)
    .then((result) => ({ invoked: true, status: result?.status ?? null }));
}
