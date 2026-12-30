import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const host = "127.0.0.1";
const port = 8788;
const root = path.resolve(process.env.TRADEXA_UPDATE_ROOT || "");

if (!process.env.TRADEXA_UPDATE_ROOT) {
  console.error("TRADEXA_UPDATE_ROOT is required.");
  process.exit(1);
}

function classify(requestPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  const query = decoded.indexOf("?");
  if (query >= 0) decoded = decoded.slice(0, query);
  if (decoded.includes("\\") || decoded.includes("\0") || decoded.includes("..")) return null;
  const parts = decoded.split("/").filter((part) => part.length > 0);
  if (parts[0] === "tradexa-updates") parts.shift();
  if (parts.length === 1 && parts[0] === "manifest.json") {
    return { relative: "manifest.json", type: "application/json; charset=utf-8" };
  }
  if (parts.length === 2 && parts[0] === "apk" && /^tradexa-[0-9]+-[0-9A-Za-z.]+\.apk$/.test(parts[1])) {
    return { relative: path.join("apk", parts[1]), type: "application/vnd.android.package-archive" };
  }
  if (parts.length === 2 && parts[0] === "notes" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.txt$/.test(parts[1])) {
    return { relative: path.join("notes", parts[1]), type: "text/plain; charset=utf-8" };
  }
  return null;
}

function send(response, status, body, type = "text/plain; charset=utf-8") {
  const payload = Buffer.from(body);
  response.writeHead(status, {
    "Content-Type": type,
    "Content-Length": payload.length,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  });
  response.end(payload);
}

const server = http.createServer((request, response) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD");
    send(response, 405, "Method not allowed\n");
    return;
  }
  const selected = classify(request.url || "/");
  if (!selected) {
    send(response, 404, "Not found\n");
    return;
  }
  const full = path.resolve(root, selected.relative);
  const relative = path.relative(root, full);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    send(response, 404, "Not found\n");
    return;
  }
  fs.stat(full, (error, stat) => {
    if (error || !stat.isFile()) {
      send(response, 404, "Not found\n");
      return;
    }
    const headers = {
      "Content-Type": selected.type,
      "Content-Length": stat.size,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": selected.relative === "manifest.json" ? "no-store" : "private, max-age=3600",
    };
    if (selected.relative.startsWith(`apk${path.sep}`)) {
      headers["Content-Disposition"] = `attachment; filename="${path.basename(full)}"`;
    }
    response.writeHead(200, headers);
    if (request.method === "HEAD") {
      response.end();
      return;
    }
    const stream = fs.createReadStream(full);
    stream.on("error", () => {
      if (!response.headersSent) send(response, 404, "Not found\n");
      else response.destroy();
    });
    response.on("close", () => stream.destroy());
    stream.pipe(response);
  });
});

server.on("error", (error) => {
  console.error(error.message);
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`listening http://${host}:${port}`);
});
