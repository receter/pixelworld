import fs from "node:fs";
import http from "node:http";
import path from "node:path";

import sirv from "sirv";
import { type WebSocket, WebSocketServer } from "ws";

import { DB_FILE, Store } from "./db.ts";
import { GameServer } from "./game.ts";
import { GoogleAuth } from "./google.ts";
import { seed } from "./seed.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const PORT = Number(process.env.PORT ?? 3001);
const DIST_DIR = path.join(ROOT, "dist");
const HEARTBEAT_MS = 30_000;
/** Where browsers reach the game. Google only redirects to addresses it knows. */
const PUBLIC_URL =
  process.env.PUBLIC_URL ||
  (process.env.NODE_ENV === "production" ? "" : "http://localhost:5175");

const store = new Store(DB_FILE);
seed(store);
store.deleteExpiredSessions();
// The privacy policy promises that expired sessions are gone within a day.
const sessionCleanup = setInterval(
  () => store.deleteExpiredSessions(),
  24 * 60 * 60 * 1000,
);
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

/**
 * Serves the built client from dist/; in dev, Vite serves it. The files are
 * looked up once at startup, so restart the server after `npm run build`.
 */
const serveStatic = fs.existsSync(DIST_DIR)
  ? sirv(DIST_DIR, {
      single: true,
      etag: true,
      setHeaders(res, pathname) {
        // The build puts a hash of the content into the names in assets/.
        res.setHeader(
          "cache-control",
          pathname.startsWith("/assets/")
            ? "public, max-age=31536000, immutable"
            : "no-cache",
        );
      },
    })
  : (_req: http.IncomingMessage, res: http.ServerResponse) => {
      res
        .writeHead(404, { "content-type": "text/plain" })
        .end(
          "Client not built. Use `npm run dev` for development or `npm run build` first.",
        );
    };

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
  game.removeInactivePlayers();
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
  clearInterval(sessionCleanup);
  game.savePositions();
  for (const ws of wss.clients) ws.close(1001, "Server shutting down");
  server.close();
  store.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
