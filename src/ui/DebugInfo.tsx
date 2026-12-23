import { useEffect, useState } from "react";

import { debugStats, TRAFFIC_WINDOW_MS } from "../game/debugStats.ts";
import styles from "./Hud.module.css";
import ui from "./ui.module.css";

const kb = (bytes: number) => (bytes / 1024).toFixed(1);

/**
 * Frames per second and socket traffic, in development only. The texts are
 * for developers, so they aren't translated and builds leave them out.
 */
export function DebugInfo() {
  const [stats, setStats] = useState(debugStats.snapshot);
  useEffect(() => {
    const timer = window.setInterval(
      () => setStats(debugStats.snapshot()),
      500,
    );
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className={`${ui.panel} ${styles.debug}`} aria-hidden>
      <span>{stats.fps} fps</span>
      <span>
        ↑ {kb(stats.upBytes)} KB/s · {stats.upMessages.toFixed(1)} msg/s
      </span>
      <span>
        ↓ {kb(stats.downBytes)} KB/s · {stats.downMessages.toFixed(1)} msg/s
      </span>
      <small>last {TRAFFIC_WINDOW_MS / 1000} s, before compression</small>
    </div>
  );
}
