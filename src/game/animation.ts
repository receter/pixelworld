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
 * The layer with `next` as its first frame, and the pixels that were painted
 * for it (`touched`) in all other frames too, for painting without choosing a
 * frame. Not only the ones that changed: the other frames can look different.
 * Pixels the stroke took back (`restored`) get what they had in `framesBefore`,
 * the other frames before the stroke.
 */
export function paintEveryFrame(
  layer: { pixels: Pixels; animation: AnimationContent | null },
  next: Pixels,
  touched: ReadonlySet<number>,
  restored: ReadonlySet<number> = new Set(),
  framesBefore: Pixels[] = [],
): { pixels: Pixels; animation: AnimationContent | null } {
  const { animation } = layer;
  if (!animation) return { pixels: next, animation };
  const frames = animation.frames.map((frame) => frame.slice());
  for (const index of restored) {
    const i = index * 4;
    frames.forEach((frame, n) => {
      const before = framesBefore.at(n);
      if (before) frame.set(before.subarray(i, i + 4), i);
    });
  }
  for (const index of touched) {
    const i = index * 4;
    for (const frame of frames) frame.set(next.subarray(i, i + 4), i);
  }
  return { pixels: next, animation: { ...animation, frames } };
}
