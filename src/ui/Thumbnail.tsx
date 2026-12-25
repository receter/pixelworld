import { useEffect, useRef } from "react";

import type { Animation, TopLayer } from "../../shared/protocol.ts";
import { frameAt } from "../game/animation.ts";
import { sizeOf } from "../game/paint.ts";
import { decodePixels, pixelsToCanvas } from "../game/pixels.ts";
import styles from "./Thumbnail.module.css";

/** One layer of a picture; without pixels nothing of it shows. */
function layerFrames(pixels: string | null, animation: Animation | null) {
  if (pixels === null) return [];
  return [pixels, ...(animation?.frames ?? [])].map((frame) => {
    const decoded = decodePixels(frame);
    return pixelsToCanvas(decoded, sizeOf(decoded));
  });
}

/**
 * A small picture of a library tile or an item, playing if it is animated.
 * A whole tile has its top layer over it, which plays at its own speed.
 */
export function Thumbnail({
  pixels,
  animation = null,
  top = null,
}: {
  pixels: string;
  animation?: Animation | null;
  top?: TopLayer | null;
}) {
  const topPixels = top?.pixels ?? null;
  const topAnimation = top?.animation ?? null;
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const layers = [
      { frames: layerFrames(pixels, animation), fps: animation?.fps ?? 1 },
      {
        frames: layerFrames(topPixels, topAnimation),
        fps: topAnimation?.fps ?? 1,
      },
    ].filter(({ frames }) => frames.length > 0);
    const show = () => {
      const now = Date.now();
      canvas.width = layers[0].frames[0].width;
      canvas.height = canvas.width;
      for (const { frames, fps } of layers) {
        const frame = frames[frameAt(frames.length, fps, now)];
        canvas.getContext("2d")!.drawImage(frame, 0, 0);
      }
    };
    show();
    const speeds = layers
      .filter(({ frames }) => frames.length > 1)
      .map(({ fps }) => fps);
    if (speeds.length === 0) return;
    // Often enough to show every frame when it is due.
    const timer = window.setInterval(show, 1000 / Math.max(...speeds) / 2);
    return () => window.clearInterval(timer);
  }, [pixels, animation, topPixels, topAnimation]);
  return <canvas ref={ref} className={styles.thumbnail} />;
}
