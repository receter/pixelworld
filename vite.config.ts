import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const GAME_SERVER = `http://localhost:${process.env.PORT ?? 3001}`;

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // The game server (server/index.ts) handles the WebSocket; Vite forwards it.
    proxy: { "/ws": { target: GAME_SERVER, ws: true } },
  },
});
