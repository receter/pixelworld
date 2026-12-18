import { useEffect, useRef } from "react";

import { sizeOf } from "../game/paint.ts";
import { decodePixels, pixelsToCanvas } from "../game/pixels.ts";
import styles from "./Thumbnail.module.css";

/** A small picture of a library tile or an item. */
export function Thumbnail({ pixels }: { pixels: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const decoded = decodePixels(pixels);
    pixelsToCanvas(decoded, sizeOf(decoded), ref.current!);
  }, [pixels]);
  return <canvas ref={ref} className={styles.thumbnail} />;
}
