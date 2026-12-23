import { AVATAR_SIZE } from "../../shared/protocol.ts";
import { brushPixels, type Pixels } from "./paint.ts";
import { hexToRgb } from "./pixels.ts";

// Profile pictures: square and opaque, of which only a pixel circle shows.

const start = Math.floor((AVATAR_SIZE - 1) / 2);

/** The pixels in the circle, as indices: the same circle as a round brush. */
const CIRCLE = new Set(
  brushPixels(AVATAR_SIZE, "round").map(
    ({ x, y }) => (y + start) * AVATAR_SIZE + x + start,
  ),
);

export function inCircle(x: number, y: number) {
  return CIRCLE.has(y * AVATAR_SIZE + x);
}

/** Copies the picture into a canvas, see-through outside the circle. */
export function avatarToCanvas(pixels: Pixels, canvas: HTMLCanvasElement) {
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const shown = pixels.slice();
  for (let i = 0; i < AVATAR_SIZE * AVATAR_SIZE; i++) {
    if (!CIRCLE.has(i)) shown[i * 4 + 3] = 0;
  }
  const image = new ImageData(shown, AVATAR_SIZE, AVATAR_SIZE);
  canvas.getContext("2d")!.putImageData(image, 0, 0);
}

/** Colors for the picture everyone has until they draw their own. */
const BACKGROUNDS = [
  "#2f6b2a",
  "#2a8a6e",
  "#5e3a22",
  "#6b3f8f",
  "#c54b8c",
  "#2361a8",
  "#b02e3c",
  "#e0603a",
];

/** A light figure on a color that comes from the name. */
export function defaultAvatar(name: string): Pixels {
  let hash = 0;
  for (const char of name.toLowerCase()) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  const background = hexToRgb(BACKGROUNDS[hash % BACKGROUNDS.length]);
  const figure = background.map((v) => Math.round(v + (255 - v) * 0.55));
  const pixels = new Uint8ClampedArray(AVATAR_SIZE * AVATAR_SIZE * 4);
  const center = (AVATAR_SIZE - 1) / 2;
  for (let y = 0; y < AVATAR_SIZE; y++) {
    for (let x = 0; x < AVATAR_SIZE; x++) {
      // A round head, and shoulders that reach the bottom of the circle.
      const head = (x - center) ** 2 + (y - 12) ** 2 <= 36;
      const body = ((x - center) / 11) ** 2 + ((y - 31) / 10) ** 2 <= 1;
      const [r, g, b] = head || body ? figure : background;
      pixels.set([r, g, b, 255], (y * AVATAR_SIZE + x) * 4);
    }
  }
  return pixels;
}
