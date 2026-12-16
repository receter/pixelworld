import type { Dir } from "../../shared/protocol.ts";
import sheetUrl from "../assets/Mage-Red.png";

// The character sheet is a grid of 32×32 frames. Each row is one facing,
// counter-clockwise from the front: down, down-right, right, up-right, up,
// up-left, left, down-left. Columns 0-3 are standing and walking; the rest
// (weapons, getting hurt, ...) isn't used yet.

/** Width and height of one frame. One sprite pixel is one world pixel. */
export const FRAME_SIZE = 32;
/** Where the hat starts, from the top of the frame. */
export const HEAD_TOP = 5;

const ROWS: Record<Dir, number> = { down: 0, right: 2, up: 4, left: 6 };
const COLUMNS = { stand: 0, between: 1, stepA: 2, stepB: 3 };

export type Frame = keyof typeof COLUMNS;

/** The shadow under the feet, as [x, y, width] rows of pixels in the frame. */
const SHADOW = [
  [12, 21, 8],
  [10, 22, 12],
  [10, 23, 12],
  [12, 24, 8],
];

const sheet = new Image();
sheet.src = sheetUrl;

/**
 * Draws the character and its shadow, with the frame's top left corner at x, y.
 * Never scaled, whatever the world's tile size. Draws nothing until the sheet
 * has loaded.
 */
export function drawCharacter(
  ctx: CanvasRenderingContext2D,
  dir: Dir,
  frame: Frame,
  x: number,
  y: number,
) {
  if (!sheet.complete || sheet.naturalWidth === 0) return;
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  for (const [sx, sy, width] of SHADOW) ctx.fillRect(x + sx, y + sy, width, 1);
  ctx.drawImage(
    sheet,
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
