// The client's side of sending only changes: tiles as shared/patch.ts
// compares them, and the changes between two of them.

import {
  applyPatch,
  type Codec,
  diffTile,
  type LayerState,
  type TilePatch,
  type TileState,
} from "../../shared/patch.ts";
import { type AnimationContent, framesOf } from "./animation.ts";
import type { TileContent } from "./GameClient.ts";
import type { Pixels } from "./paint.ts";
import { decodePixels, encodePixels } from "./pixels.ts";

// Views, not copies: pixels are never changed in place.
export const bytesOf = (pixels: Uint8ClampedArray<ArrayBuffer>) =>
  new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
export const pixelsOf = (bytes: Uint8Array): Pixels =>
  new Uint8ClampedArray(
    bytes.buffer as ArrayBuffer,
    bytes.byteOffset,
    bytes.byteLength,
  );

export const CODEC: Codec = {
  encode: (bytes) => encodePixels(pixelsOf(bytes)),
  decode: (text) => bytesOf(decodePixels(text)),
};

const layerState = (
  pixels: Pixels,
  animation: AnimationContent | null,
): LayerState => ({
  frames: framesOf(pixels, animation).map(bytesOf),
  fps: animation?.fps ?? null,
});

const layerContent = ({ frames, fps }: LayerState) => ({
  pixels: pixelsOf(frames[0]),
  animation:
    fps === null ? null : { fps, frames: frames.slice(1).map(pixelsOf) },
});

export function stateOf(content: TileContent | undefined): TileState | null {
  if (!content) return null;
  const { top } = content;
  return {
    bottom: layerState(content.pixels, content.animation),
    top: top && {
      ...layerState(top.pixels, top.animation),
      hideWhenUnder: top.hideWhenUnder,
    },
    walkable: content.walkable,
    hitbox: content.hitbox && bytesOf(content.hitbox),
    interaction: content.interaction,
  };
}

export function contentOf(state: TileState | null): TileContent {
  if (!state) return null;
  const { top } = state;
  return {
    ...layerContent(state.bottom),
    walkable: state.walkable,
    hitbox: state.hitbox && pixelsOf(state.hitbox),
    interaction: state.interaction,
    top: top && { ...layerContent(top), hideWhenUnder: top.hideWhenUnder },
  };
}

/** A change to a cell: what changed in its tile, or a whole tile, or none. */
export type Change = { patch: TilePatch } | { whole: TileState | null };

/** What turns one into the other, or null if they are the same. */
export function changeBetween(
  before: TileState | null,
  after: TileState | null,
): Change | null {
  if (!after) return before ? { whole: null } : null;
  if (!before) return { whole: after };
  const patch = diffTile(before, after, CODEC);
  return patch && { patch };
}

/** Undefined when the change doesn't fit the tile. */
export function applyChange(
  state: TileState | null,
  change: Change,
  frameBytes: number,
): TileState | null | undefined {
  if ("whole" in change) return change.whole;
  if (!state) return undefined;
  return applyPatch(state, change.patch, CODEC, frameBytes) ?? undefined;
}
