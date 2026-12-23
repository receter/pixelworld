import { useEffect, useRef } from "react";

import type { Animation } from "../../shared/protocol.ts";
import { frameAt } from "../game/animation.ts";
import { sizeOf } from "../game/paint.ts";
import { decodePixels, pixelsToCanvas } from "../game/pixels.ts";
import styles from "./Thumbnail.module.css";

/** A small picture of a library tile or an item, playing if it is animated. */
export function Thumbnail({
  pixels,
  animation = null,
}: {
  pixels: string;
  animation?: Animation | null;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const frames = [pixels, ...(animation?.frames ?? [])].map((frame) => {
      const decoded = decodePixels(frame);
      return pixelsToCanvas(decoded, sizeOf(decoded));
    });
    const show = () => {
      const index = frameAt(frames.length, animation?.fps ?? 1, Date.now());
      const frame = frames[index];
      canvas.width = frame.width;
      canvas.height = frame.height;
      canvas.getContext("2d")!.drawImage(frame, 0, 0);
    };
    show();
    if (!animation || frames.length < 2) return;
    // Often enough to show every frame when it is due.
    const timer = window.setInterval(show, 1000 / animation.fps / 2);
    return () => window.clearInterval(timer);
  }, [pixels, animation]);
  return <canvas ref={ref} className={styles.thumbnail} />;
}
