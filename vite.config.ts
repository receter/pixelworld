import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const GAME_SERVER = `http://localhost:${process.env.PORT ?? 3001}`;

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Google sign-in only works on this port, because Google has to know the address.
    port: 5175,
    // The game server (server/index.ts) handles these; Vite forwards them.
    proxy: {
      "/ws": { target: GAME_SERVER, ws: true },
      "/auth": { target: GAME_SERVER },
    },
  },
});
