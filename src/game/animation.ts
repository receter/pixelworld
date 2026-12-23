// Animated layers: the frames after a layer's pixels, and which one shows.

import type { Animation } from "../../shared/protocol.ts";
import type { Pixels } from "./paint.ts";
import { decodePixels, encodePixels } from "./pixels.ts";

/** An Animation with its frames decoded. */
export interface AnimationContent {
  fps: number;
  /** The frames after the layer's pixels. */
  frames: Pixels[];
}

export const decodeAnimation = (
  animation: Animation | null,
): AnimationContent | null =>
  animation && {
    fps: animation.fps,
    frames: animation.frames.map(decodePixels),
  };

export const encodeAnimation = (
  animation: AnimationContent | null,
): Animation | null =>
  animation && {
    fps: animation.fps,
    frames: animation.frames.map(encodePixels),
  };

/** A layer's frames in order, its pixels first. */
export const framesOf = (
  pixels: Pixels,
  animation: AnimationContent | null,
): Pixels[] => [pixels, ...(animation?.frames ?? [])];

/**
 * Which of `count` frames shows at `now` (ms). It follows the clock, so all
 * players see the same one and layers with the same speed stay in step.
 */
export function frameAt(count: number, fps: number, now: number): number {
  return count <= 1 ? 0 : Math.floor((now * fps) / 1000) % count;
}

/** The canvas of the frame a layer shows at `now`. */
export function canvasAt(
  layer: { canvases: HTMLCanvasElement[]; animation: AnimationContent | null },
  now: number,
): HTMLCanvasElement {
  const { canvases, animation } = layer;
  return canvases[frameAt(canvases.length, animation?.fps ?? 1, now)];
}
