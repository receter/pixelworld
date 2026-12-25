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

/**
 * The layer with its first frame painted over with `next`, and the pixels that
 * changes in all other frames too, for painting without choosing a frame.
 */
export function paintEveryFrame(
  layer: { pixels: Pixels; animation: AnimationContent | null },
  next: Pixels,
): { pixels: Pixels; animation: AnimationContent | null } {
  const { pixels, animation } = layer;
  if (!animation) return { pixels: next, animation };
  const frames = animation.frames.map((frame) => frame.slice());
  for (let i = 0; i < next.length; i += 4) {
    const same = [0, 1, 2, 3].every((c) => pixels[i + c] === next[i + c]);
    if (same) continue;
    for (const frame of frames) frame.set(next.subarray(i, i + 4), i);
  }
  return { pixels: next, animation: { ...animation, frames } };
}
