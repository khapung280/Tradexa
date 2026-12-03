import { afterEach, describe, expect, it } from "vitest";
import {
  dashboardHostAllowed,
  dashboardMobilePeer,
  dashboardOriginAllowed,
  dashboardPeerAllowed,
  dashboardPeerFromConnection,
  handleDashboardRequest,
  normalizeDashboardPeer,
} from "../src/web/api.ts";
import { bindDashboardHosts, dashboardBindAddresses, dashboardBindAllowed, openDashboardListener } from "../src/web/server.ts";

const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const PHONE = "203.0.113.20";
const LAPTOP = "203.0.113.10";

afterEach(() => {
  delete process.env.TAILSCALE_BIND_IP;
  delete process.env.TAILSCALE_ALLOWED_PEER_IP;
  delete process.env.TAILSCALE_ALLOWED_HOST;
  delete process.env.TAILSCALE_ALLOWED_ORIGIN;
});

function useTailscaleFixture(): void {
  process.env.TAILSCALE_BIND_IP = LAPTOP;
  process.env.TAILSCALE_ALLOWED_PEER_IP = PHONE;
  process.env.TAILSCALE_ALLOWED_HOST = `${LAPTOP}:8787`;
  process.env.TAILSCALE_ALLOWED_ORIGIN = `http://${LAPTOP}:8787`;
}

function request(peer: string, extras: Partial<Parameters<typeof handleDashboardRequest>[0]> = {}) {
  return handleDashboardRequest({
    method: "GET",
    path: "/api/settings",
    search: new URLSearchParams(),
    peer,
    authorization: null,
    host: "127.0.0.1:8787",
    nowMs: NOW,
    token: null,
    ...extras,
  });
}

describe("Tailscale dashboard access", () => {
  it("keeps localhost access and the exact phone peer", async () => {
    useTailscaleFixture();
    expect((await request("127.0.0.1")).status).toBe(200);
    expect((await request("::1", { host: "[::1]:8787" })).status).toBe(200);
    expect((await request("::ffff:127.0.0.1")).status).toBe(200);
    const phone = await request(`::ffff:${PHONE}`, { host: `${LAPTOP}:8787`, origin: `http://${LAPTOP}:8787` });
    expect(phone.status).toBe(200);
    expect(phone.body).toContain("\"secretsIncluded\":false");
    expect(phone.body).toContain("\"dashboardPostsRequireToken\":true");
  });

  it("rejects other Tailscale addresses, the whole carrier range, and LAN clients", async () => {
    useTailscaleFixture();
    for (const peer of ["100.64.0.1", "100.111.8.8", LAPTOP, "192.168.1.20", "10.0.0.8", "203.0.113.8", "::ffff:192.168.1.50", "::ffff:0203.0.113.20"]) {
      expect((await request(peer, { host: `${LAPTOP}:8787` })).status).toBe(403);
    }
    expect(dashboardPeerAllowed(PHONE)).toBe(true);
    expect(dashboardPeerAllowed("100.64.0.1")).toBe(false);
    expect(normalizeDashboardPeer(`::ffff:${PHONE}`)).toBe(PHONE);
    expect(dashboardMobilePeer(`::ffff:${PHONE}`)).toBe(true);
    expect(dashboardMobilePeer("127.0.0.1")).toBe(false);
  });

  it("checks the exact host and origin and ignores a spoofed forwarding header", async () => {
    useTailscaleFixture();
    expect(dashboardHostAllowed("127.0.0.1:8787")).toBe(true);
    expect(dashboardHostAllowed("localhost:8787")).toBe(true);
    expect(dashboardHostAllowed("[::1]:8787")).toBe(true);
    expect(dashboardHostAllowed(`${LAPTOP}:8787`)).toBe(true);
    expect(dashboardHostAllowed(`${LAPTOP}`)).toBe(false);
    expect(dashboardHostAllowed(`${LAPTOP}:80`)).toBe(false);
    expect(dashboardHostAllowed(`evil.${LAPTOP}:8787`)).toBe(false);
    expect(dashboardHostAllowed("192.168.1.20:8787")).toBe(false);
    expect(dashboardOriginAllowed(`http://${LAPTOP}:8787`)).toBe(true);
    expect(dashboardOriginAllowed("http://127.0.0.1:8787")).toBe(true);
    expect(dashboardOriginAllowed("http://localhost:8787")).toBe(true);
    expect(dashboardOriginAllowed("http://[::1]:8787")).toBe(true);
    expect(dashboardOriginAllowed(`http://${LAPTOP}:80`)).toBe(false);
    expect(dashboardOriginAllowed(`http://${PHONE}:8787`)).toBe(false);
    expect(dashboardOriginAllowed("https://127.0.0.1:8787")).toBe(false);
    expect(dashboardOriginAllowed(`http://user@${LAPTOP}:8787`)).toBe(false);
    expect((await request(PHONE, { host: "evil.example" })).status).toBe(403);
    expect((await request(PHONE, { host: `${LAPTOP}:8787`, origin: "http://evil.example" })).status).toBe(403);
    expect(dashboardPeerFromConnection("192.168.1.20")).toBe("192.168.1.20");
    expect(dashboardPeerAllowed(dashboardPeerFromConnection("192.168.1.20"))).toBe(false);
  });

  it("rejects mobile writes and still requires the decisions token", async () => {
    useTailscaleFixture();
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const response = await request(PHONE, { method, host: `${LAPTOP}:8787`, path: "/api/order" });
      expect(response.status).toBe(405);
      expect(response.body).toContain("read-only");
      expect(response.body).toContain("\"ordersEnabled\":false");
      expect(response.body).toContain("\"liveTradingEnabled\":false");
    }
    const decisions = await request(PHONE, { host: `${LAPTOP}:8787`, path: "/api/decisions" });
    expect(decisions.status).toBe(403);
    expect(decisions.body).toContain("DASHBOARD_TOKEN");
    const localPost = await request("127.0.0.1", { method: "POST", path: "/api/order" });
    expect(localPost.status).toBe(403);
    expect(localPost.body).toContain("No order was sent.");
  });

  it("keeps localhost listening when the Tailscale address cannot bind and shares one handler", async () => {
    useTailscaleFixture();
    const calls: string[] = [];
    const failed = await bindDashboardHosts({
      port: 8787,
      hosts: ["127.0.0.1", LAPTOP, "0.0.0.0", "::", "192.168.1.20"],
      listen: async (host) => {
        calls.push(host);
        if (host === LAPTOP) {
          const error = new Error("unavailable") as NodeJS.ErrnoException;
          error.code = "EADDRNOTAVAIL";
          throw error;
        }
      },
    });
    expect(failed.map((item) => item.reason)).toEqual(["listening", "EADDRNOTAVAIL", "dashboard_bind_rejected", "dashboard_bind_rejected", "dashboard_bind_rejected"]);
    expect(calls).toEqual(["127.0.0.1", LAPTOP]);
    expect(dashboardBindAllowed("0.0.0.0")).toBe(false);
    expect(dashboardBindAddresses()).toEqual(["127.0.0.1", LAPTOP]);

    let hits = 0;
    const handler = ((_req, res) => {
      hits += 1;
      res.end("shared-handler");
    }) as Parameters<typeof openDashboardListener>[2];
    const local = openDashboardListener(0, "127.0.0.1", handler);
    const tailscale = openDashboardListener(0, LAPTOP, handler);
    expect(local).not.toBeNull();
    expect(tailscale).not.toBeNull();
    if (local === null || tailscale === null) {
      return;
    }
    const ready = (server: typeof local) => new Promise<boolean>((resolve) => {
      if (server.listening) {
        resolve(true);
        return;
      }
      const timer = setTimeout(() => resolve(server.listening), 500);
      server.once("listening", () => {
        clearTimeout(timer);
        resolve(true);
      });
    });
    expect(await ready(local)).toBe(true);
    const tailscaleUp = await ready(tailscale);
    const localPort = (local.address() as { port: number }).port;
    const localBody = await fetch(`http://127.0.0.1:${localPort}/`).then((response) => response.text());
    expect(localBody).toBe("shared-handler");
    if (tailscaleUp) {
      const tailscalePort = (tailscale.address() as { port: number }).port;
      const tailscaleBody = await fetch(`http://${LAPTOP}:${tailscalePort}/`).then((response) => response.text());
      expect(tailscaleBody).toBe("shared-handler");
      expect(hits).toBe(2);
    } else {
      expect(hits).toBe(1);
    }
    local.close();
    tailscale.close();
  });
});
