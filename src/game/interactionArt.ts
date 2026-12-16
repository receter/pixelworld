import type { WorldText } from "../../shared/protocol.ts";
import { drawText, TEXT_HEIGHT, textWidth, wrapText } from "./pixelText.ts";

// The speech bubble and the "you can interact" indicator, in world pixels.

const INK = "#1c1b29";
const PAPER = "#f4f1e4";
const COLORS: Record<string, string> = {
  "#": INK,
  o: PAPER,
  g: "#f6c445",
};

const MAX_TEXT_WIDTH = 120;
const LINE_HEIGHT = TEXT_HEIGHT + 3;
const PADDING = 4;

/** The bottom edge of the bubble opens into a tail. */
const TAIL = ["#ooooo#", ".#ooo#.", "..#o#..", "...#..."];

/** A mouse with its right button lit, because that is the key to press. */
const MOUSE = [
  "..#####..",
  ".#oo#gg#.",
  "#ooo#ggg#",
  "#ooo#ggg#",
  "#ooo#ggg#",
  "#########",
  "#ooooooo#",
  "#ooooooo#",
  "#ooooooo#",
  ".#ooooo#.",
  "..#####..",
];
export const INDICATOR_WIDTH = MOUSE[0].length;
export const INDICATOR_HEIGHT = MOUSE.length;

function drawArt(
  ctx: CanvasRenderingContext2D,
  rows: string[],
  x: number,
  y: number,
) {
  rows.forEach((row, dy) =>
    [...row].forEach((dot, dx) => {
      if (!COLORS[dot]) return;
      ctx.fillStyle = COLORS[dot];
      ctx.fillRect(x + dx, y + dy, 1, 1);
    }),
  );
}

/** Draws the indicator with its top left corner at x, y. */
export function drawIndicator(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
) {
  drawArt(ctx, MOUSE, x, y);
}

const bubbles = new WeakMap<WorldText, HTMLCanvasElement>();

function bubbleCanvas(text: WorldText): HTMLCanvasElement {
  const cached = bubbles.get(text);
  if (cached) return cached;

  const lines = wrapText(text.text, MAX_TEXT_WIDTH);
  const contentWidth = Math.max(TAIL[0].length, ...lines.map(textWidth));
  const width = contentWidth + 2 * PADDING;
  const height =
    lines.length * LINE_HEIGHT - (LINE_HEIGHT - TEXT_HEIGHT) + 2 * PADDING;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height + TAIL.length - 1;
  const ctx = canvas.getContext("2d")!;
  // A box with a one pixel outline and its corner pixels left out.
  ctx.fillStyle = INK;
  ctx.fillRect(1, 0, width - 2, height);
  ctx.fillRect(0, 1, width, height - 2);
  ctx.fillStyle = PAPER;
  ctx.fillRect(1, 1, width - 2, height - 2);
  drawArt(ctx, TAIL, Math.floor((width - TAIL[0].length) / 2), height - 1);

  ctx.fillStyle = INK;
  lines.forEach((line, i) => {
    const x = Math.floor((width - textWidth(line)) / 2);
    drawText(ctx, line, x, PADDING + i * LINE_HEIGHT);
  });
  bubbles.set(text, canvas);
  return canvas;
}

/** Draws a speech bubble centred on `cx`, with the tip of its tail at `bottom`. */
export function drawBubble(
  ctx: CanvasRenderingContext2D,
  text: WorldText,
  cx: number,
  bottom: number,
) {
  const canvas = bubbleCanvas(text);
  ctx.drawImage(
    canvas,
    Math.round(cx - canvas.width / 2),
    bottom - canvas.height,
  );
}
