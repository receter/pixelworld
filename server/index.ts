import fs from "node:fs";
import http from "node:http";
import path from "node:path";

import { type WebSocket, WebSocketServer } from "ws";

import { Store } from "./db.ts";
import { GameServer } from "./game.ts";
import { GoogleAuth } from "./google.ts";
import { seed } from "./seed.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const PORT = Number(process.env.PORT ?? 3001);
const DB_FILE = process.env.DB_FILE ?? path.join(ROOT, "data", "pixelworld.db");
const DIST_DIR = path.join(ROOT, "dist");
const HEARTBEAT_MS = 30_000;
/** Where browsers reach the game. Google only redirects to addresses it knows. */
const PUBLIC_URL =
  process.env.PUBLIC_URL ||
  (process.env.NODE_ENV === "production" ? "" : "http://localhost:5175");

const store = new Store(DB_FILE);
seed(store);
store.deleteExpiredSessions();
const google = new GoogleAuth({
  publicUrl: PUBLIC_URL.replace(/\/+$/, ""),
  clientId: process.env.GOOGLE_CLIENT_ID ?? "",
  clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
});
const game = new GameServer(
  store,
  google,
  (process.env.SIGNUP_CODE ?? "").trim(),
);

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

/** Serves the built client from dist/ (after `npm run build`); in dev, Vite serves it. */
function serveStatic(req: http.IncomingMessage, res: http.ServerResponse) {
  let file: string;
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    file = path.join(DIST_DIR, decodeURIComponent(url.pathname));
  } catch {
    res.writeHead(400).end();
    return;
  }
  // Never serve anything outside dist/.
  if (!file.startsWith(DIST_DIR + path.sep) && file !== DIST_DIR) {
    res.writeHead(403).end();
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(DIST_DIR, "index.html");
  }
  if (!fs.existsSync(file)) {
    res
      .writeHead(404, { "content-type": "text/plain" })
      .end(
        "Client not built. Use `npm run dev` for development or `npm run build` first.",
      );
    return;
  }
  res.writeHead(200, {
    "content-type":
      CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream",
  });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  if (!google.handleRequest(req, res)) serveStatic(req, res);
});
const wss = new WebSocketServer({
  server,
  path: "/ws",
  maxPayload: 256 * 1024,
  // Tiles are mostly flat colors, so they compress very well.
  perMessageDeflate: true,
});

const alive = new WeakMap<WebSocket, boolean>();
wss.on("connection", (ws, req) => {
  alive.set(ws, true);
  ws.on("pong", () => alive.set(ws, true));
  game.handleConnection(ws, google.ticketFrom(req));
});

// Drop connections that stopped answering pings (closed laptops, lost Wi-Fi).
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.get(ws)) {
      ws.terminate();
      continue;
    }
    alive.set(ws, false);
    ws.ping();
  }
}, HEARTBEAT_MS);

server.listen(PORT, () => {
  console.log(`[server] listening on http://localhost:${PORT} (WebSocket /ws)`);
  console.log(`[server] database: ${path.relative(ROOT, DB_FILE)}`);
  console.log(
    google.enabled
      ? `[server] Google sign-in: on, for ${PUBLIC_URL}`
      : "[server] Google sign-in: off, see .env.example",
  );
});

function shutdown() {
  clearInterval(heartbeat);
  for (const ws of wss.clients) ws.close(1001, "Server shutting down");
  server.close();
  store.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
