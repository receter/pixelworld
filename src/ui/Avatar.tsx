import { useEffect, useRef } from "react";

import { AVATAR_SIZE } from "../../shared/protocol.ts";
import { avatarToCanvas } from "../game/avatar.ts";
import type { Pixels } from "../game/paint.ts";
import styles from "./Avatar.module.css";

/** A profile picture, `scale` screen pixels per pixel, round. */
export function Avatar({ pixels, scale }: { pixels: Pixels; scale: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => avatarToCanvas(pixels, ref.current!), [pixels]);
  const size = AVATAR_SIZE * scale;
  return (
    <canvas
      ref={ref}
      className={styles.avatar}
      style={{ width: size, height: size }}
    />
  );
}
