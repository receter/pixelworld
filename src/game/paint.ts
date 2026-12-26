import { type Rgba, TRANSPARENT } from "./pixels.ts";

// Pure painting operations on square RGBA buffers. Each returns a new buffer.
// Painting replaces pixels including their alpha; only pasting blends. Each also
// adds the indexes of the pixels it covers to `touched`, even if they already
// looked like that.

export type Pixels = Uint8ClampedArray<ArrayBuffer>;
export type Point = { x: number; y: number };
/** A rectangle of pixels, such as a selection. */
export type Region = Point & { width: number; height: number };
/** Which pixels may change, e.g. only those inside a selection. */
export type Allowed = (x: number, y: number) => boolean;
/** RGBA pixels of any size, such as something copied. */
export type Picture = { pixels: Pixels; width: number; height: number };

export const sizeOf = (pixels: Pixels) =>
  Math.round(Math.sqrt(pixels.length / 4));

export function colorAt(pixels: Pixels, { x, y }: Point): Rgba {
  const i = (y * sizeOf(pixels) + x) * 4;
  return [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]];
}

function setPixel(
  pixels: Pixels,
  size: number,
  x: number,
  y: number,
  [r, g, b, a]: Rgba,
) {
  const i = (y * size + x) * 4;
  pixels[i] = r;
  pixels[i + 1] = g;
  pixels[i + 2] = b;
  pixels[i + 3] = a;
}

/** Invisible pixels are all the same, whatever color they have stored. */
function sameColor(a: Rgba, b: Rgba) {
  return a[3] === b[3] && (a[3] === 0 || a.every((v, i) => v === b[i]));
}

// How tools change the color of a pixel. The strength goes from 0 to 1.

/** Takes away opacity, so that going over a pixel again erases more of it. */
export function eraseColor([r, g, b, a]: Rgba, strength: number): Rgba {
  const alpha = Math.max(0, a - Math.round(strength * 255));
  return alpha === 0 ? TRANSPARENT : [r, g, b, alpha];
}

// Rounded away from the old color, so weak strokes add up to black and white.

export function darkenColor([r, g, b, a]: Rgba, strength: number): Rgba {
  const darken = (v: number) => Math.floor(v * (1 - strength));
  return [darken(r), darken(g), darken(b), a];
}

export function lightenColor([r, g, b, a]: Rgba, strength: number): Rgba {
  const lighten = (v: number) => Math.ceil(v + (255 - v) * strength);
  return [lighten(r), lighten(g), lighten(b), a];
}

export type BrushShape = "round" | "square";

/**
 * The pixels a brush covers, relative to the pixel it is at. Even sizes reach
 * one pixel further right and down.
 */
export function brushPixels(size: number, shape: BrushShape): Point[] {
  const start = -Math.floor((size - 1) / 2);
  const center = (size - 1) / 2;
  // A bit inside the circle, so small round brushes look round: 3 is a plus.
  const limit = Math.max(0, (size / 2) ** 2 - 0.5);
  const points: Point[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = (x - center) ** 2 + (y - center) ** 2;
      if (shape === "square" || distance <= limit) {
        points.push({ x: x + start, y: y + start });
      }
    }
  }
  return points;
}

/**
 * Changes the pixels along a line (Bresenham) with a brush, so fast strokes
 * don't leave gaps. Skips the ones already in `touched`: within one stroke, every
 * pixel changes only once.
 */
export function drawLine(
  pixels: Pixels,
  from: Point,
  to: Point,
  brush: Point[],
  change: (color: Rgba) => Rgba,
  touched: Set<number>,
  allowed?: Allowed,
): Pixels {
  const next = pixels.slice();
  const size = sizeOf(next);
  const stamp = (cx: number, cy: number) => {
    for (const offset of brush) {
      const x = cx + offset.x;
      const y = cy + offset.y;
      const inside = x >= 0 && y >= 0 && x < size && y < size;
      const index = y * size + x;
      if (!inside || touched.has(index) || (allowed && !allowed(x, y)))
        continue;
      touched.add(index);
      setPixel(next, size, x, y, change(colorAt(next, { x, y })));
    }
  };
  for (const { x, y } of linePoints(from, to)) stamp(x, y);
  return next;
}

/** The way of a thin stroke, with the color each pixel had if it was painted there. */
export type Trail = (Point & { old: Rgba | null })[];

/**
 * Like `drawLine` with a brush of one pixel, but keeps the stroke one pixel wide
 * ("pixel-perfect"): where it goes around a corner, as in every step of a
 * hand-drawn diagonal, the pixel in the corner gets its old color back once the
 * next one is painted. Takes those out of `touched` and adds them to `restored`.
 * `trail` is where the stroke has been and is continued.
 */
export function drawThinLine(
  pixels: Pixels,
  from: Point,
  to: Point,
  change: (color: Rgba) => Rgba,
  touched: Set<number>,
  trail: Trail,
  restored: Set<number>,
  allowed?: Allowed,
): Pixels {
  const next = pixels.slice();
  const size = sizeOf(next);
  for (const { x, y } of linePoints(from, to)) {
    const last = trail.at(-1);
    // Every line starts where the one before it ended.
    if (last?.x === x && last.y === y) continue;
    const before = trail.at(-2);
    // Without an old color, the stroke was there before and needs the pixel.
    if (before && last?.old && isCorner(before, last, { x, y })) {
      const index = last.y * size + last.x;
      setPixel(next, size, last.x, last.y, last.old);
      touched.delete(index);
      restored.add(index);
      trail.pop();
    }
    const inside = x >= 0 && y >= 0 && x < size && y < size;
    const index = y * size + x;
    let old: Rgba | null = null;
    if (inside && !touched.has(index) && (!allowed || allowed(x, y))) {
      old = colorAt(next, { x, y });
      touched.add(index);
      setPixel(next, size, x, y, change(old));
    }
    trail.push({ x, y, old });
  }
  return next;
}

/** Whether `b` is next to both, while `a` and `c` already touch diagonally. */
function isCorner(a: Point, b: Point, c: Point) {
  return (
    Math.abs(a.x - c.x) === 1 &&
    Math.abs(a.y - c.y) === 1 &&
    ((b.x === a.x && b.y === c.y) || (b.x === c.x && b.y === a.y))
  );
}

/** The points of a line from one to the other (Bresenham), both included. */
export function linePoints(from: Point, to: Point): Point[] {
  const points: Point[] = [];
  let { x, y } = from;
  const dx = Math.abs(to.x - x);
  const dy = -Math.abs(to.y - y);
  const sx = x < to.x ? 1 : -1;
  const sy = y < to.y ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    points.push({ x, y });
    if (x === to.x && y === to.y) return points;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}

/**
 * Flood fills from every pixel along a line, so dragging the fill tool fills
 * every area it crosses, each once. Returns `pixels` itself if nothing changed.
 */
export function fillLine(
  pixels: Pixels,
  from: Point,
  to: Point,
  color: Rgba,
  touched: Set<number>,
  allowed?: Allowed,
): Pixels {
  const size = sizeOf(pixels);
  let next = pixels;
  for (const { x, y } of linePoints(from, to)) {
    if (x < 0 || y < 0 || x >= size || y >= size) continue;
    if (allowed && !allowed(x, y)) continue;
    next = floodFill(next, { x, y }, color, touched, allowed);
  }
  return next;
}

/**
 * Flood fills the 4-connected area of the same color as `start`, except for
 * what is already in `touched`. Returns `pixels` itself if nothing changed.
 */
export function floodFill(
  pixels: Pixels,
  start: Point,
  color: Rgba,
  touched: Set<number>,
  allowed?: Allowed,
): Pixels {
  const size = sizeOf(pixels);
  const target = colorAt(pixels, start);

  // Also walks an area that has the color already, to know what it covers.
  const next = pixels.slice();
  const stack: Point[] = [start];
  while (stack.length) {
    const { x, y } = stack.pop()!;
    if (x < 0 || y < 0 || x >= size || y >= size) continue;
    const index = y * size + x;
    if (touched.has(index) || (allowed && !allowed(x, y))) continue;
    if (!sameColor(colorAt(next, { x, y }), target)) continue;
    touched.add(index);
    setPixel(next, size, x, y, color);
    stack.push(
      { x: x + 1, y },
      { x: x - 1, y },
      { x, y: y + 1 },
      { x, y: y - 1 },
    );
  }
  return sameColor(target, color) ? pixels : next;
}

/** Whether they look different at one of these pixels. */
export function differAt(a: Pixels, b: Pixels, indexes: Iterable<number>) {
  for (const index of indexes) {
    for (let i = index * 4; i < index * 4 + 4; i++) {
      if (a[i] !== b[i]) return true;
    }
  }
  return false;
}

/** The pixels in a region, which has to be inside them. */
export function cropPixels(pixels: Pixels, region: Region): Picture {
  const size = sizeOf(pixels);
  const { x, y, width, height } = region;
  const cropped = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * size + x) * 4;
    cropped.set(pixels.subarray(start, start + width * 4), row * width * 4);
  }
  return { pixels: cropped, width, height };
}

/**
 * Puts a picture over the pixels with its top left at `at`, blended by how
 * opaque it is, so its transparent parts leave what is there. What falls
 * outside the pixels is left out.
 */
export function pastePicture(
  pixels: Pixels,
  picture: Picture,
  at: Point,
  touched: Set<number>,
): Pixels {
  const size = sizeOf(pixels);
  const next = pixels.slice();
  const { width, height } = picture;
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const x = at.x + px;
      const y = at.y + py;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const from = (py * width + px) * 4;
      const to = (y * size + x) * 4;
      const alpha = picture.pixels[from + 3] / 255;
      if (alpha === 0) continue;
      touched.add(y * size + x);
      const below = (next[to + 3] / 255) * (1 - alpha);
      const total = alpha + below;
      for (let c = 0; c < 3; c++) {
        next[to + c] =
          (picture.pixels[from + c] * alpha + next[to + c] * below) / total;
      }
      next[to + 3] = total * 255;
    }
  }
  return next;
}

/** Makes a region of the pixels transparent. */
export function clearRegion(
  pixels: Pixels,
  region: Region,
  touched: Set<number>,
): Pixels {
  const size = sizeOf(pixels);
  const next = pixels.slice();
  for (let y = region.y; y < region.y + region.height; y++) {
    for (let x = region.x; x < region.x + region.width; x++) {
      touched.add(y * size + x);
      setPixel(next, size, x, y, TRANSPARENT);
    }
  }
  return next;
}

/** The part of a region that is on a square of this size, or null. */
export function clipRegion(region: Region, size: number): Region | null {
  const x = Math.max(0, region.x);
  const y = Math.max(0, region.y);
  const width = Math.min(size, region.x + region.width) - x;
  const height = Math.min(size, region.y + region.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** The region between two corners, both included. */
export function regionBetween(a: Point, b: Point): Region {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x) + 1,
    height: Math.abs(a.y - b.y) + 1,
  };
}

export function isInside({ x, y }: Point, region: Region) {
  return (
    x >= region.x &&
    y >= region.y &&
    x < region.x + region.width &&
    y < region.y + region.height
  );
}
