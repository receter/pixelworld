import type { Character } from "../../shared/characters.ts";
import type { Dir } from "../../shared/protocol.ts";
import mageRedUrl from "../assets/Mage-Red.png";
import manBaldUrl from "../assets/Man-Bald.png";
import witchGreenUrl from "../assets/Witch-Green.png";
import womanBlondeUrl from "../assets/Woman-Blonde.png";

// Each character sheet is a grid of 32×32 frames. Each row is one facing,
// counter-clockwise from the front: down, down-right, right, up-right, up,
// up-left, left, down-left. Columns 0-3 are standing and walking; the rest
// (weapons, getting hurt, ...) isn't used yet.

/** Width and height of one frame. One sprite pixel is one world pixel. */
export const FRAME_SIZE = 32;
/**
 * The sheet of each character, and where its head (or hat) starts from the
 * top of the frame. The feet are at the same place in all of them.
 */
const SHEETS: Record<Character, { url: string; headTop: number }> = {
  "mage-red": { url: mageRedUrl, headTop: 5 },
  "woman-blonde": { url: womanBlondeUrl, headTop: 6 },
  "man-bald": { url: manBaldUrl, headTop: 7 },
  "witch-green": { url: witchGreenUrl, headTop: 1 },
};

export const sheetUrl = (character: Character) => SHEETS[character].url;
export const headTop = (character: Character) => SHEETS[character].headTop;

/** The middle of the feet in the frame: this is at the player's position. */
export const FEET = { x: 16, y: 21 } as const;

const ROWS: Record<Dir, number> = {
  down: 0,
  downRight: 1,
  right: 2,
  upRight: 3,
  up: 4,
  upLeft: 5,
  left: 6,
  downLeft: 7,
};
const COLUMNS = { stand: 0, between: 1, stepA: 2, stepB: 3 };

export type Frame = keyof typeof COLUMNS;

/** The shadow under the feet, as [x, y, width] rows of pixels in the frame. */
const SHADOW = [
  [12, 21, 8],
  [10, 22, 12],
  [10, 23, 12],
  [12, 24, 8],
];

/** Loaded when a character is first drawn. */
const images = new Map<Character, HTMLImageElement>();
/** The walking frames as outlines, made from the sheet when first needed. */
const outlines = new Map<Character, HTMLCanvasElement>();

/** The sheet, once it has loaded. */
function loaded(character: Character): HTMLImageElement | null {
  let image = images.get(character);
  if (!image) {
    image = new Image();
    image.src = SHEETS[character].url;
    images.set(character, image);
  }
  return image.complete && image.naturalWidth > 0 ? image : null;
}

/** Light on the edge of the character, dark around it, to show on any color. */
const OUTLINE_INNER = [255, 255, 255, 170];
const OUTLINE_OUTER = [0, 0, 0, 90];

function makeOutlines(sheet: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Object.keys(COLUMNS).length * FRAME_SIZE;
  canvas.height = sheet.naturalHeight;
  const { width, height } = canvas;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(sheet, 0, 0);
  const source = ctx.getImageData(0, 0, width, height).data;
  const result = ctx.createImageData(width, height);
  const isBody = (x: number, y: number) =>
    x >= 0 &&
    y >= 0 &&
    x < width &&
    y < height &&
    source[(y * width + x) * 4 + 3] > 127;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const body = isBody(x, y);
      const onEdge =
        isBody(x - 1, y) !== body ||
        isBody(x + 1, y) !== body ||
        isBody(x, y - 1) !== body ||
        isBody(x, y + 1) !== body;
      if (!onEdge) continue;
      result.data.set(
        body ? OUTLINE_INNER : OUTLINE_OUTER,
        (y * width + x) * 4,
      );
    }
  }
  ctx.putImageData(result, 0, 0);
  return canvas;
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  dir: Dir,
  frame: Frame,
  x: number,
  y: number,
) {
  ctx.drawImage(
    source,
    COLUMNS[frame] * FRAME_SIZE,
    ROWS[dir] * FRAME_SIZE,
    FRAME_SIZE,
    FRAME_SIZE,
    x,
    y,
    FRAME_SIZE,
    FRAME_SIZE,
  );
}

/**
 * Draws the character and its shadow, with the frame's top left corner at x, y.
 * Never scaled, whatever the world's tile size. Draws nothing until the sheet
 * has loaded.
 */
export function drawCharacter(
  ctx: CanvasRenderingContext2D,
  character: Character,
  dir: Dir,
  frame: Frame,
  x: number,
  y: number,
) {
  const sheet = loaded(character);
  if (!sheet) return;
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  for (const [sx, sy, width] of SHADOW) ctx.fillRect(x + sx, y + sy, width, 1);
  drawFrame(ctx, sheet, dir, frame, x, y);
}

/** Draws only the outline of the character, positioned like drawCharacter. */
export function drawOutline(
  ctx: CanvasRenderingContext2D,
  character: Character,
  dir: Dir,
  frame: Frame,
  x: number,
  y: number,
) {
  const sheet = loaded(character);
  if (!sheet) return;
  let outline = outlines.get(character);
  if (!outline) {
    outline = makeOutlines(sheet);
    outlines.set(character, outline);
  }
  drawFrame(ctx, outline, dir, frame, x, y);
}
