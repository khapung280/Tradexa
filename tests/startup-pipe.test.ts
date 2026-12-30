import { createHash, randomBytes } from "node:crypto";
import net from "node:net";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { adapterLaunchCommand } from "../src/jforex/demoClient.ts";
import { identifyProcess } from "../src/jforex/processIdentity.ts";
import { javaInstantFromFileTime, openStartupChannel, startupFrame } from "../src/jforex/startupPipe.ts";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("startup pipe", () => {
  it("formats a Windows FILETIME the way Java Instant prints it", () => {
    expect(javaInstantFromFileTime("116444736000000000")).toBe("1970-01-01T00:00:00Z");
    expect(javaInstantFromFileTime("116444736000000000").includes("capability")).toBe(false);
    expect(javaInstantFromFileTime("nope")).toBeNull();
  });

  it("keeps the capability out of the discovery arguments and delivers it once", async () => {
    const capability = randomBytes(32).toString("hex");
    const frame = startupFrame(4242, "2026-12-05T13:38:51.649Z", "11111111-2222-4333-8444-555555555555", capability);
    expect(frame).not.toBeNull();
    const channel = await openStartupChannel();
    expect(channel.ok).toBe(true);
    if (!channel.ok) return;
    try {
      expect(channel.args).toHaveLength(5);
      expect(channel.args[0]).toMatch(/^tradexa-start-[0-9a-f]{32}$/);
      expect(channel.args[1]).toBe(String(process.pid));
      expect(channel.args[4]).toMatch(/^[0-9a-f]{64}$/);
      const first = await readPipe(channel.args[0]);
      const second = await readPipe(channel.args[0]);
      const text = first.subarray(4).toString("utf8").trim().split("\n");
      expect(text[0]).toBe("v1");
      expect(text[1]).toMatch(/^[0-9a-f]{64}$/);
      expect(channel.args.join("\n")).not.toContain(text[1]);
      expect(channel.args[4]).toBe(createHash("sha256").update(text[1], "utf8").digest("hex"));
      expect(second.length).toBe(0);
    } finally {
      channel.close();
    }
  });

  it("matches the live Java parent instant without starting the adapter", async () => {
    const observed = identifyProcess(process.pid);
    expect(observed.state).toBe("alive");
    if (observed.state !== "alive") return;
    const expected = javaInstantFromFileTime(observed.creationFileTime);
    const directory = mkdtempSync(join(tmpdir(), "tradexa-parent-instant-"));
    directories.push(directory);
    const source = join(directory, "ParentInstantProbe.java");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(source, `import java.time.Instant;
public class ParentInstantProbe {
  public static void main(String[] args) {
    ProcessHandle parent = ProcessHandle.current().parent().orElse(null);
    if (parent == null) { System.out.println("missing"); return; }
    System.out.println(parent.pid());
    System.out.println(parent.info().startInstant().map(Instant::toString).orElse(""));
  }
}
`);
    const executable = adapterLaunchCommand().executable;
    const javac = join(executable, "..", "javac.exe");
    await run(javac, [source, "-d", directory]);
    const printed = await run(executable, ["-cp", directory, "ParentInstantProbe"]);
    const [pid, creation] = printed.stdout.trim().split(/\r?\n/);
    expect(pid).toBe(String(process.pid));
    expect(creation).toBe(expected);
  });

  it("runs the named-pipe handoff in a real Java process without the adapter", async () => {
    const executable = adapterLaunchCommand().executable;
    const classes = join(process.cwd(), "services", "dukascopy-demo-adapter", "target", "classes");
    const directory = mkdtempSync(join(tmpdir(), "tradexa-handoff-probe-"));
    directories.push(directory);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(directory, "StartupHandoffProbe.java"), `public class StartupHandoffProbe {
  public static void main(String[] args) {
    var accepted = com.tradexa.jforexdemo.StartupHandoff.exchange(args);
    if (accepted == null) System.exit(2);
    System.out.println("POST_AUTH_MARKER");
  }
}
`);
    await run(join(executable, "..", "javac.exe"), ["-cp", classes, join(directory, "StartupHandoffProbe.java"), "-d", directory]);
    const channel = await openStartupChannel();
    expect(channel.ok).toBe(true);
    if (!channel.ok) return;
    try {
      const success = await runCode(executable, ["-cp", `${directory};${classes}`, "StartupHandoffProbe", ...channel.args]);
      expect(success.code).toBe(0);
      expect(success.stdout).toContain("POST_AUTH_MARKER");
      expect(success.stdout).not.toContain("ProtocolServer");
      const wrong = channel.args.slice();
      wrong[1] = "1";
      const mismatched = await runCode(executable, ["-cp", `${directory};${classes}`, "StartupHandoffProbe", ...wrong]);
      expect(mismatched.code).not.toBe(0);
      expect(mismatched.stdout).not.toContain("POST_AUTH_MARKER");
      expect(mismatched.stderr).toContain("pid_mismatch");
    } finally {
      channel.close();
    }
    const observed = identifyProcess(process.pid);
    expect(observed.state).toBe("alive");
    if (observed.state !== "alive") return;
    const creation = javaInstantFromFileTime(observed.creationFileTime);
    expect(creation).not.toBeNull();
    const common = ["tradexa-start-" + "ab".repeat(16), String(process.pid), creation ?? "", "11111111-2222-4333-8444-555555555555", "ab".repeat(32)];
    await expectProbe(executable, directory, classes, common, "bad");
    await expectProbe(executable, directory, classes, common, "empty");
    await expectProbe(executable, directory, classes, common, "hold");
  }, 30_000);
});

function readPipe(name: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const socket = net.connect(`\\\\.\\pipe\\${name}`);
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(Buffer.concat(chunks));
    }, 2000);
    socket.on("data", (chunk) => chunks.push(chunk));
    socket.on("end", () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks));
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function run(command: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return runCode(command, args).then((result) => {
    if (result.code !== 0) throw new Error(`${command} ${result.code} ${result.stderr}`);
    return result;
  });
}

function runCode(command: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), 8_000);
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

async function expectProbe(executable: string, directory: string, classes: string, args: string[], mode: "bad" | "empty" | "hold"): Promise<void> {
  const name = args[0];
  const close = await serve(name, mode);
  try {
    const result = await runCode(executable, ["-cp", `${directory};${classes}`, "StartupHandoffProbe", ...args]);
    expect(result.stdout).not.toContain("POST_AUTH_MARKER");
    expect(result.code).not.toBe(0);
    if (mode === "bad") expect(result.stderr).toContain("malformed");
    if (mode === "empty") expect(result.stderr).toContain("missing");
    if (mode === "hold") expect(result.stderr).toContain("timeout");
  } finally {
    close();
  }
}

function serve(name: string, mode: "bad" | "empty" | "hold"): Promise<() => void> {
  const server = net.createServer((socket) => {
    if (mode === "bad") socket.end(Buffer.from([0, 0, 0, 4, 110, 111, 112, 101]));
    else if (mode === "empty") socket.end();
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(`\\\\.\\pipe\\${name}`, () => resolve(() => server.close()));
  });
}
