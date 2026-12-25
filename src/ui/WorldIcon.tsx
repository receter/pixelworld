import { useEffect, useRef } from "react";

import { ORIGIN } from "../../shared/protocol.ts";
import type { GameClient } from "../game/GameClient.ts";
import styles from "./WorldIcon.module.css";

/** A world's icon is its origin tile, where everyone arrives. */
export function WorldIcon({
  client,
  tilesVersion,
  size: wanted = 64,
}: {
  client: GameClient;
  /** Draws again when this changes. */
  tilesVersion: number;
  /** About this many screen pixels wide, in whole ones per tile pixel. */
  size?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { tileSize } = client;
  useEffect(() => {
    const canvas = ref.current!;
    canvas.width = tileSize;
    canvas.height = tileSize;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, tileSize, tileSize);
    const tile = client.getTile(ORIGIN.x, ORIGIN.y);
    if (tile) ctx.drawImage(tile.canvas, 0, 0);
    if (tile?.top) ctx.drawImage(tile.top.canvas, 0, 0);
  }, [client, tileSize, tilesVersion]);
  const size = Math.max(1, Math.round(wanted / tileSize)) * tileSize;
  return (
    <canvas
      ref={ref}
      className={styles.icon}
      style={{ width: size, height: size }}
    />
  );
}
