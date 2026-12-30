import { config as loadDotenv } from "dotenv";
import { createServer, type IncomingMessage, type RequestListener, type Server, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createAiProvider } from "../ai/index.js";
import { TokenBudget } from "../budget/ledger.js";
import { readAiConfig, readBudgetConfig, readRiskLimits } from "../config/env.js";
import { openChatStore } from "../db/store.js";
import { dashboardHostAllowed, dashboardMobilePeer, dashboardOriginAllowed, dashboardPeerAllowed, dashboardPeerFromConnection, handleDashboardRequest, tailscaleBindIp } from "./api.js";
import { startWatchdog } from "../alerts/watchdogRunner.js";
import { startDashboardMarketMonitor } from "../trader-market-monitor/worker.js";
import { DEFAULT_DEMO_CANDLE_STORE_PATH } from "../jforex/demoSignalPanel.js";

const FILES: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/styles.css": { file: "styles.css", type: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/marketClock.js": { file: "marketClock.js", type: "text/javascript; charset=utf-8" },
};

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

export function dashboardAsset(pathname: string): { file: string; type: string } | null {
  return FILES[pathname] ?? null;
}

const PUBLIC_ROOT = resolve("src/web/public");
/** Exact `true` only. This changes dashboard bind addresses and nothing else. */
export function dashboardLocalhostOnly(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TRADEXA_DASHBOARD_LOCALHOST_ONLY === "true";
}

export function dashboardBindAddresses(env: NodeJS.ProcessEnv = process.env): string[] {
  if (dashboardLocalhostOnly(env)) return ["127.0.0.1"];
  const bind = env === process.env ? tailscaleBindIp() : tailscaleBindIpFrom(env);
  return bind === null || bind === "127.0.0.1" ? ["127.0.0.1"] : ["127.0.0.1", bind];
}

export function dashboardBindAllowed(host: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (dashboardLocalhostOnly(env)) return host === "127.0.0.1";
  const bind = env === process.env ? tailscaleBindIp() : tailscaleBindIpFrom(env);
  return host === "127.0.0.1" || host === bind;
}

function tailscaleBindIpFrom(env: NodeJS.ProcessEnv): string | null {
  const value = env.TAILSCALE_BIND_IP?.trim() ?? "";
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  if (match === null || value === "0.0.0.0") return null;
  const octets = match.slice(1).map((part) => Number(part));
  if (octets.some((part) => !Number.isInteger(part) || part > 255)) return null;
  return value;
}

export async function bindDashboardHosts(input: {
  port: number;
  hosts: readonly string[];
  listen: (host: string, port: number) => Promise<void>;
}): Promise<{ host: string; ok: boolean; reason: string }[]> {
  const results: { host: string; ok: boolean; reason: string }[] = [];
  for (const host of input.hosts) {
    if (!dashboardBindAllowed(host)) {
      results.push({ host, ok: false, reason: "dashboard_bind_rejected" });
      continue;
    }
    try {
      await input.listen(host, input.port);
      results.push({ host, ok: true, reason: "listening" });
    } catch (error) {
      const code = error instanceof Error && "code" in error ? String((error as NodeJS.ErrnoException).code) : "error";
      results.push({ host, ok: false, reason: code });
      const detail = host === "127.0.0.1"
        ? `Tradexa dashboard localhost listener failed: ${code}`
        : `Tradexa dashboard Tailscale listener on ${host}:${input.port} failed: ${code}. Localhost remains available. No wildcard bind was attempted.`;
      console.error(detail);
    }
  }
  return results;
}

export function startDashboard(requestedPort?: number): void {
  const dotenvResult = loadDotenv({ quiet: true });
  if (dotenvResult.error !== undefined && dotenvResult.error.code !== "ENOENT") {
    throw new Error(`Could not load the .env file (${dotenvResult.error.code}).`);
  }
  const requested = process.env.DASHBOARD_PORT?.trim() ?? "";
  const port = requestedPort ?? (/^[0-9]+$/.test(requested) ? Number(requested) : 8787);
  const token = process.env.DASHBOARD_TOKEN?.trim() ?? "";
  const store = openChatStore();
  const ai = readAiConfig(process.env);
  const provider = ai === null ? null : createAiProvider(ai);
  const budget = new TokenBudget(store, readBudgetConfig(process.env));
  const riskLimits = readRiskLimits(process.env);
  const handler = dashboardRequestListener({
    token: token.length > 0 ? token : null,
    store,
    provider,
    budget,
    riskLimits,
    demoCandleStorePath: process.env.TRADEXA_DEMO_CANDLE_STORE?.trim() || DEFAULT_DEMO_CANDLE_STORE_PATH,
  });
  for (const host of dashboardBindAddresses()) {
    openDashboardListener(port, host, handler);
  }
  startWatchdog(process.env);
  const monitor = startDashboardMarketMonitor();
  if (!monitor.started) {
    console.error(`Tradexa market monitor did not start: ${monitor.reason ?? "unknown"}`);
  } else {
    console.log("Tradexa market monitor started. Read-only. Monitoring stops when this backend or the computer stops.");
  }
}

export function dashboardRequestListener(deps: {
  token: string | null;
  store: ReturnType<typeof openChatStore>;
  provider: ReturnType<typeof createAiProvider> | null;
  budget: TokenBudget;
  riskLimits: ReturnType<typeof readRiskLimits>;
  demoCandleStorePath: string;
}): RequestListener {
  return async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const peer = dashboardPeerFromConnection(req.socket.remoteAddress);
    const host = typeof req.headers.host === "string" ? req.headers.host : "";
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : null;
    if (!dashboardPeerAllowed(peer) || !dashboardHostAllowed(host) || (origin !== null && origin.length > 0 && !dashboardOriginAllowed(origin))) {
      rejectDashboard(res, 403, "The dashboard accepts connections from this machine and one approved Tailscale device only.");
      return;
    }
    const mobileResume = dashboardMobilePeer(peer) && req.method === "POST" && url.pathname === "/api/mobile/collector/resume-request";
    const mobilePush = dashboardMobilePeer(peer) && req.method === "POST" && (url.pathname === "/api/mobile/push/register" || url.pathname === "/api/mobile/push/test");
    if (dashboardMobilePeer(peer) && req.method !== "GET" && req.method !== "HEAD" && !mobileResume && !mobilePush) {
      rejectDashboard(res, 405, "Mobile dashboard access is read-only. No order was sent.");
      return;
    }
    let body: string | undefined;
    if (req.method === "POST" && (url.pathname === "/api/mobile/push/register" || url.pathname === "/api/mobile/push/test")) {
      try {
        body = await readLimitedBody(req);
      } catch {
        rejectDashboard(res, 400, "Invalid notification payload.");
        return;
      }
    }
    if (url.pathname.startsWith("/api/")) {
      const result = await handleDashboardRequest({
        method: req.method ?? "GET",
        path: url.pathname,
        search: url.searchParams,
        peer,
        authorization: typeof req.headers.authorization === "string" ? req.headers.authorization : null,
        host,
        origin,
        nowMs: Date.now(),
        token: deps.token,
        store: deps.store,
        provider: deps.provider,
        budget: deps.budget,
        riskLimits: deps.riskLimits,
        demoCandleStorePath: deps.demoCandleStorePath,
        stockDashboard: { allowNetwork: true },
        ...(body !== undefined ? { body } : {}),
      });
      res.writeHead(result.status, { "content-type": result.contentType, "cache-control": "no-store", ...SECURITY_HEADERS });
      res.end(result.body);
      return;
    }
    const asset = dashboardAsset(url.pathname);
    if (asset === null) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8", ...SECURITY_HEADERS });
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "content-type": asset.type, "cache-control": "no-store", ...SECURITY_HEADERS });
    res.end(readFileSync(resolve(PUBLIC_ROOT, asset.file)));
  };
}

async function readLimitedBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 8_192) throw new Error("body_too_large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function rejectDashboard(res: ServerResponse, status: number, error: string): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SECURITY_HEADERS });
  res.end(JSON.stringify({
    error,
    ordersEnabled: false,
    orderAuthorized: false,
    executionAvailable: false,
    manualDemoExecutionEnabled: false,
    liveTradingEnabled: false,
  }));
}

export function openDashboardListener(port: number, host: string, handler: RequestListener): Server | null {
  if (!dashboardBindAllowed(host)) {
    console.error(`Tradexa dashboard refused to bind ${host}. No wildcard bind was attempted.`);
    return null;
  }
  const server = createServer(handler);
  server.once("error", (error: NodeJS.ErrnoException) => {
    const code = error.code ?? "error";
    if (host === "127.0.0.1") {
      console.error(`Tradexa dashboard localhost listener failed: ${code}`);
      return;
    }
    console.error(`Tradexa dashboard Tailscale listener on ${host}:${port} failed: ${code}. Localhost remains available. No wildcard bind was attempted.`);
  });
  server.listen(port, host, () => {
    const address = server.address();
    const actualPort = address !== null && typeof address === "object" ? address.port : port;
    console.log(`Tradexa dashboard listening on http://${host}:${actualPort}`);
  });
  return server;
}

if (process.argv[1]?.endsWith("server.ts") || process.argv[1]?.endsWith("server.js")) {
  startDashboard();
}
