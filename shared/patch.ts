// Tile edits as changes: only the pixels and settings that changed travel,
// in both directions. The client and the server use the same rules here to
// work out a change and to apply it.

import { type Interaction, MAX_FPS, MAX_FRAMES, MIN_FPS } from "./protocol.ts";

/** A layer: its frames, its own pixels first, and its speed. */
export interface LayerState {
  frames: Uint8Array[];
  /** Null when it isn't animated; then it has one frame. */
  fps: number | null;
}

/** A tile as both sides compare it. Frames are RGBA bytes, never changed in place. */
export interface TileState {
  bottom: LayerState;
  top: (LayerState & { hideWhenUnder: boolean }) | null;
  walkable: boolean;
  hitbox: Uint8Array | null;
  interaction: Interaction | null;
}

/** One frame that changed: all its pixels, or `runs` of the ones that did. */
export interface FramePatch {
  index: number;
  pixels?: string;
  runs?: string;
}

/** What changed in a layer. Missing fields stay as they are. */
export interface LayerPatch {
  /** How many frames it has now. New ones come with all their pixels. */
  count?: number;
  fps?: number | null;
  frames?: FramePatch[];
}

/**
 * What changed in a tile. Missing fields stay as they are; a top layer that
 * wasn't there comes whole, and null removes it.
 */
export interface TilePatch {
  bottom?: LayerPatch;
  top?: (LayerPatch & { hideWhenUnder?: boolean }) | null;
  walkable?: boolean;
  hitbox?: string | null;
  interaction?: Interaction | null;
}

/** Base64, which the browser and Node do differently. */
export interface Codec {
  encode: (bytes: Uint8Array) => string;
  decode: (text: string) => Uint8Array;
}

// Pixel runs: for each run of changed pixels its first pixel and length (two
// bytes each, little endian), then their RGBA bytes.

const RUN_HEADER = 4;

/** The pixels of `after` that differ from `before`, or null if none do. */
export function pixelRuns(
  before: Uint8Array,
  after: Uint8Array,
): Uint8Array | null {
  const count = after.length / 4;
  const same = (pixel: number) => {
    const i = pixel * 4;
    return (
      before[i] === after[i] &&
      before[i + 1] === after[i + 1] &&
      before[i + 2] === after[i + 2] &&
      before[i + 3] === after[i + 3]
    );
  };
  const runs: [number, number][] = [];
  for (let pixel = 0; pixel < count;) {
    if (same(pixel)) {
      pixel++;
      continue;
    }
    let end = pixel + 1;
    // A single unchanged pixel costs as much as the header of a new run.
    while (end < count && (!same(end) || (end + 1 < count && !same(end + 1)))) {
      end++;
    }
    runs.push([pixel, end]);
    pixel = end;
  }
  if (runs.length === 0) return null;

  const size = runs.reduce((sum, [a, b]) => sum + RUN_HEADER + (b - a) * 4, 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const [start, end] of runs) {
    view.setUint16(at, start, true);
    view.setUint16(at + 2, end - start, true);
    bytes.set(after.subarray(start * 4, end * 4), at + RUN_HEADER);
    at += RUN_HEADER + (end - start) * 4;
  }
  return bytes;
}

/** A copy of `pixels` with the runs applied, or null if they don't fit. */
export function applyRuns(
  pixels: Uint8Array,
  runs: Uint8Array,
): Uint8Array | null {
  const result = pixels.slice();
  const view = new DataView(runs.buffer, runs.byteOffset, runs.byteLength);
  const count = pixels.length / 4;
  for (let at = 0; at < runs.length;) {
    if (at + RUN_HEADER > runs.length) return null;
    const start = view.getUint16(at, true);
    const length = view.getUint16(at + 2, true);
    at += RUN_HEADER;
    const end = at + length * 4;
    if (length === 0 || start + length > count || end > runs.length) {
      return null;
    }
    result.set(runs.subarray(at, end), start * 4);
    at = end;
  }
  return result;
}

const sameBytes = (a: Uint8Array | null, b: Uint8Array | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.length === b.length &&
    a.every((value, i) => value === b[i]));

// Working out a change

function diffLayer(
  before: LayerState | null,
  after: LayerState,
  codec: Codec,
): LayerPatch | undefined {
  const patch: LayerPatch = {};
  const old = before?.frames ?? [];
  if (!before || old.length !== after.frames.length) {
    patch.count = after.frames.length;
  }
  if (!before || before.fps !== after.fps) patch.fps = after.fps;
  const frames: FramePatch[] = [];
  after.frames.forEach((frame, index) => {
    const previous = old[index];
    const runs = previous && pixelRuns(previous, frame);
    if (previous && !runs) return;
    // Runs are only worth it while they are smaller than the frame.
    frames.push(
      runs && runs.length < frame.length
        ? { index, runs: codec.encode(runs) }
        : { index, pixels: codec.encode(frame) },
    );
  });
  if (frames.length > 0) patch.frames = frames;
  return Object.keys(patch).length > 0 ? patch : undefined;
}

/** What turns `before` into `after`, or null if they are the same. */
export function diffTile(
  before: TileState,
  after: TileState,
  codec: Codec,
): TilePatch | null {
  const patch: TilePatch = {};
  const bottom = diffLayer(before.bottom, after.bottom, codec);
  if (bottom) patch.bottom = bottom;
  if (!after.top) {
    if (before.top) patch.top = null;
  } else {
    const top: NonNullable<TilePatch["top"]> =
      diffLayer(before.top, after.top, codec) ?? {};
    if (before.top?.hideWhenUnder !== after.top.hideWhenUnder) {
      top.hideWhenUnder = after.top.hideWhenUnder;
    }
    if (Object.keys(top).length > 0) patch.top = top;
  }
  if (before.walkable !== after.walkable) patch.walkable = after.walkable;
  if (!sameBytes(before.hitbox, after.hitbox)) {
    patch.hitbox = after.hitbox && codec.encode(after.hitbox);
  }
  if (
    JSON.stringify(before.interaction) !== JSON.stringify(after.interaction)
  ) {
    patch.interaction = after.interaction;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

// Applying a change, which the server gets from players: anything can be wrong

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function applyLayer(
  layer: LayerState | null,
  patch: unknown,
  codec: Codec,
  frameBytes: number,
): LayerState | null {
  if (!isObject(patch)) return null;
  const count = patch.count ?? layer?.frames.length;
  const fps = patch.fps === undefined ? (layer?.fps ?? null) : patch.fps;
  if (!Number.isInteger(count) || !((count as number) >= 1)) return null;
  if ((count as number) > MAX_FRAMES) return null;
  if (fps === null ? count !== 1 : !isSpeed(fps)) return null;
  const frames: (Uint8Array | undefined)[] = Array.from(
    { length: count as number },
    (_, i) => layer?.frames[i],
  );
  const changes = patch.frames ?? [];
  if (!Array.isArray(changes)) return null;
  const seen = new Set<number>();
  for (const change of changes as unknown[]) {
    if (!isObject(change)) return null;
    const { index, pixels, runs } = change;
    if (!Number.isInteger(index) || seen.has(index as number)) return null;
    const i = index as number;
    if (i < 0 || i >= frames.length) return null;
    seen.add(i);
    const previous = frames[i];
    if (typeof pixels === "string") {
      const bytes = codec.decode(pixels);
      if (bytes.length !== frameBytes) return null;
      frames[i] = bytes;
    } else if (typeof runs === "string" && previous) {
      const next = applyRuns(previous, codec.decode(runs));
      if (!next) return null;
      frames[i] = next;
    } else {
      return null;
    }
  }
  if (frames.some((frame) => !frame)) return null;
  return { frames: frames as Uint8Array[], fps: fps as number | null };
}

const isSpeed = (fps: unknown): fps is number =>
  Number.isInteger(fps) &&
  (fps as number) >= MIN_FPS &&
  (fps as number) <= MAX_FPS;

/**
 * The tile with the change applied, or null if it doesn't fit the tile. The
 * interaction and the hitbox's length are checked by whoever applies it.
 */
export function applyPatch(
  state: TileState,
  patch: unknown,
  codec: Codec,
  frameBytes: number,
): TileState | null {
  if (!isObject(patch)) return null;
  const next = { ...state };
  if (patch.bottom !== undefined) {
    const bottom = applyLayer(state.bottom, patch.bottom, codec, frameBytes);
    if (!bottom) return null;
    next.bottom = bottom;
  }
  if (patch.top === null) {
    next.top = null;
  } else if (patch.top !== undefined) {
    const top = applyLayer(state.top, patch.top, codec, frameBytes);
    const hide = isObject(patch.top)
      ? (patch.top.hideWhenUnder ?? state.top?.hideWhenUnder)
      : undefined;
    if (!top || typeof hide !== "boolean") return null;
    next.top = { ...top, hideWhenUnder: hide };
  }
  if (patch.walkable !== undefined) {
    if (typeof patch.walkable !== "boolean") return null;
    next.walkable = patch.walkable;
  }
  if (patch.hitbox !== undefined) {
    if (patch.hitbox !== null && typeof patch.hitbox !== "string") return null;
    next.hitbox = patch.hitbox === null ? null : codec.decode(patch.hitbox);
  }
  if (patch.interaction !== undefined) {
    next.interaction = patch.interaction as Interaction | null;
  }
  return next;
}
