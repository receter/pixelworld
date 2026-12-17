import type { Rgba } from "./pixels.ts";

// Pure painting operations on square RGBA buffers. Each returns a new buffer.
// Painting replaces pixels including their alpha; it never blends.

export type Pixels = Uint8ClampedArray<ArrayBuffer>;
export type Point = { x: number; y: number };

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
  if (x < 0 || y < 0 || x >= size || y >= size) return;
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

/** Draws a 1px line (Bresenham), so fast strokes don't leave gaps. */
export function drawLine(
  pixels: Pixels,
  from: Point,
  to: Point,
  color: Rgba,
): Pixels {
  const next = pixels.slice();
  const size = sizeOf(next);
  let { x, y } = from;
  const dx = Math.abs(to.x - x);
  const dy = -Math.abs(to.y - y);
  const sx = x < to.x ? 1 : -1;
  const sy = y < to.y ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    setPixel(next, size, x, y, color);
    if (x === to.x && y === to.y) break;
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
  return next;
}

/** Flood fills the 4-connected area of the same color as `start`. */
export function floodFill(pixels: Pixels, start: Point, color: Rgba): Pixels {
  const size = sizeOf(pixels);
  const target = colorAt(pixels, start);
  if (sameColor(target, color)) return pixels;

  const next = pixels.slice();
  const stack: Point[] = [start];
  while (stack.length) {
    const { x, y } = stack.pop()!;
    if (x < 0 || y < 0 || x >= size || y >= size) continue;
    if (!sameColor(colorAt(next, { x, y }), target)) continue;
    setPixel(next, size, x, y, color);
    stack.push(
      { x: x + 1, y },
      { x: x - 1, y },
      { x, y: y + 1 },
      { x, y: y - 1 },
    );
  }
  return next;
}
