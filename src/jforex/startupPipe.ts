import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { identifyProcess } from "./processIdentity.js";

/**
 * One Windows named pipe for a single adapter start.
 * The pipe name is how the child finds the channel. It is not a secret.
 * The capability bytes are written once and are not placed in argv, the environment, a file, or stdin.
 * A process running as the same Windows user can still open the pipe. This is not protection against that user.
 * Closing after the first write is application behavior, not an OS one-time guarantee.
 */
const WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
const net = require("node:net");
const frame = Buffer.from(workerData.frame);
let delivered = false;
const server = net.createServer((socket) => {
  if (delivered) {
    socket.end();
    return;
  }
  delivered = true;
  const outgoing = Buffer.from(frame);
  socket.end(outgoing, () => {
    outgoing.fill(0);
    frame.fill(0);
  });
});
server.once("error", (error) => parentPort.postMessage({ ok: false, error: error && error.code ? error.code : "error" }));
server.listen(workerData.pipePath, () => parentPort.postMessage({ ok: true }));
parentPort.on("message", (message) => {
  if (message === "close") server.close();
});
`;

export type StartupChannel = {
  ok: true;
  args: string[];
  close: () => void;
} | {
  ok: false;
  code: "process_identity_unverified" | "startup_pipe_unavailable";
};

export function javaInstantFromFileTime(fileTime: string): string | null {
  if (!/^\d{10,20}$/.test(fileTime)) {
    return null;
  }
  const unixMs = Number((BigInt(fileTime) - 116444736000000000n) / 10000n);
  if (!Number.isSafeInteger(unixMs)) {
    return null;
  }
  const iso = new Date(unixMs).toISOString();
  return iso.endsWith(".000Z") ? `${iso.slice(0, -5)}Z` : iso;
}

export function startupFrame(pid: number, creation: string, sessionId: string, capabilityHex: string): Buffer | null {
  if (!/^[0-9a-f]{64}$/.test(capabilityHex) || sessionId.length === 0 || creation.length === 0) {
    return null;
  }
  const body = Buffer.from(`v1\n${capabilityHex}\n${pid}\n${creation}\n${sessionId}\n`, "utf8");
  if (body.length > 512) {
    return null;
  }
  const frame = Buffer.alloc(4 + body.length);
  frame.writeUInt32BE(body.length, 0);
  body.copy(frame, 4);
  body.fill(0);
  return frame;
}

export async function openStartupChannel(): Promise<StartupChannel> {
  if (process.platform !== "win32") {
    return { ok: false, code: "startup_pipe_unavailable" };
  }
  const observed = identifyProcess(process.pid);
  if (observed.state !== "alive") {
    return { ok: false, code: "process_identity_unverified" };
  }
  const creation = javaInstantFromFileTime(observed.creationFileTime);
  if (creation === null) {
    return { ok: false, code: "process_identity_unverified" };
  }
  const capability = randomBytes(32).toString("hex");
  const capabilityHash = createHash("sha256").update(capability, "utf8").digest("hex");
  const sessionId = randomUUID();
  const pipeName = `tradexa-start-${randomBytes(16).toString("hex")}`;
  const frame = startupFrame(process.pid, creation, sessionId, capability);
  if (frame === null) {
    return { ok: false, code: "startup_pipe_unavailable" };
  }
  const worker = new Worker(WORKER, {
    eval: true,
    workerData: { pipePath: `\\\\.\\pipe\\${pipeName}`, frame },
  });
  frame.fill(0);
  const ready = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 2_000);
    worker.once("message", (message: { ok?: boolean }) => {
      clearTimeout(timer);
      resolve(message.ok === true);
    });
    worker.once("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
  const close = (): void => {
    worker.postMessage("close");
    void worker.terminate();
  };
  if (!ready) {
    close();
    return { ok: false, code: "startup_pipe_unavailable" };
  }
  return {
    ok: true,
    args: [pipeName, String(process.pid), creation, sessionId, capabilityHash],
    close,
  };
}
