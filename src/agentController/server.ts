import { createServer, type Server } from "node:http";
import { listenHostAllowed, createAgentController, type AgentController } from "./service.js";

export { createAgentController };

/** Listens on loopback, and on one verified Tailscale address when one is supplied. */
export function startAgentControllerServer(controller: AgentController, host: string, port: number, readHead: () => string, tailscale: string | null = null, allowedPeer: string | null = null): Server {
  if (!listenHostAllowed(host, tailscale)) {
    throw new Error("public_bind_rejected");
  }
  const server = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/agent") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > 8_192) {
        res.writeHead(413, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "body_too_large" }));
        return;
      }
      chunks.push(buffer);
    }
    const result = await controller.handle({
      authorization: req.headers.authorization ?? null,
      body: Buffer.concat(chunks).toString("utf8"),
      nowMs: Date.now(),
      head: readHead(),
      remoteAddress: req.socket.remoteAddress ?? "",
      allowedPeer,
    });
    res.writeHead(result.status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(result.body));
  });
  server.listen(port, host);
  return server;
}
