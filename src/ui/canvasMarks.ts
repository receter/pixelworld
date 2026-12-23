import type { Point, Region } from "../game/paint.ts";

// Marks on the paint canvas, drawn at screen resolution over the scaled-up
// pixels. `step` is the size of one pixel on the canvas, the border included:
// the tile starts at one step.

/** Thin lines around every pixel when there is room, and every eight. */
export function drawGrid(
  ctx: CanvasRenderingContext2D,
  step: number,
  tileSize: number,
  cellSize: number,
) {
  const lines = (from: number, to: number, every: number, style: string) => {
    const start = Math.round(from * step);
    const end = Math.round(to * step);
    ctx.beginPath();
    for (let i = from; i <= to; i += every) {
      const v = Math.round(i * step) + 0.5;
      ctx.moveTo(v, start);
      ctx.lineTo(v, end);
      ctx.moveTo(start, v);
      ctx.lineTo(end, v);
    }
    ctx.strokeStyle = style;
    ctx.lineWidth = 1;
    ctx.stroke();
  };
  if (cellSize >= 6) lines(0, tileSize + 2, 1, "rgba(255,255,255,0.07)");
  lines(1, tileSize + 1, 8, "rgba(255,255,255,0.2)");
}

/** A dashed gold line across the tile under the row `row`. */
export function drawGuide(
  ctx: CanvasRenderingContext2D,
  step: number,
  tileSize: number,
  row: number,
  line: number,
) {
  const y = Math.round((row + 1) * step) + 0.5;
  ctx.beginPath();
  ctx.moveTo(Math.round(step), y);
  ctx.lineTo(Math.round((tileSize + 1) * step), y);
  ctx.lineWidth = line * 3;
  ctx.strokeStyle = "rgba(0,0,0,0.6)";
  ctx.stroke();
  ctx.setLineDash([line * 6, line * 4]);
  ctx.lineWidth = line;
  ctx.strokeStyle = "#f6c445";
  ctx.stroke();
  ctx.setLineDash([]);
}

/** A selection or something being moved: black with white dashes. */
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  step: number,
  region: Region,
  line: number,
) {
  const left = Math.round((region.x + 1) * step) + 0.5;
  const top = Math.round((region.y + 1) * step) + 0.5;
  const width = Math.round(region.width * step);
  const height = Math.round(region.height * step);
  ctx.lineWidth = line;
  ctx.strokeStyle = "#000";
  ctx.strokeRect(left, top, width, height);
  ctx.setLineDash([line * 4, line * 4]);
  ctx.strokeStyle = "#fff";
  ctx.strokeRect(left, top, width, height);
  ctx.setLineDash([]);
}

/** The outline of the pixels a brush at `at` covers, `covered` relative to it. */
export function drawOutline(
  ctx: CanvasRenderingContext2D,
  step: number,
  at: Point,
  covered: Point[],
  line: number,
) {
  const keys = new Set(covered.map(({ x, y }) => `${x},${y}`));
  const px = (v: number) => Math.round(v * step) + 0.5;
  ctx.beginPath();
  for (const { x, y } of covered) {
    const left = px(at.x + 1 + x);
    const top = px(at.y + 1 + y);
    const right = px(at.x + 2 + x);
    const bottom = px(at.y + 2 + y);
    if (!keys.has(`${x},${y - 1}`)) {
      ctx.moveTo(left, top);
      ctx.lineTo(right, top);
    }
    if (!keys.has(`${x},${y + 1}`)) {
      ctx.moveTo(left, bottom);
      ctx.lineTo(right, bottom);
    }
    if (!keys.has(`${x - 1},${y}`)) {
      ctx.moveTo(left, top);
      ctx.lineTo(left, bottom);
    }
    if (!keys.has(`${x + 1},${y}`)) {
      ctx.moveTo(right, top);
      ctx.lineTo(right, bottom);
    }
  }
  ctx.lineCap = "square";
  ctx.lineWidth = line * 3;
  ctx.strokeStyle = "#000";
  ctx.stroke();
  ctx.lineWidth = line;
  ctx.strokeStyle = "#fff";
  ctx.stroke();
}
