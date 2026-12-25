import { cellAt, HITBOX, hitboxArea, type Position } from "./movement.ts";
import { type Dir, DIR_DELTA, type Interaction } from "./protocol.ts";

/** What a cell offers. A cell without a tile isn't walkable. */
export interface InteractableCell {
  walkable: boolean;
  interaction: Interaction | null;
  hasItem: boolean;
}

/** Using an item takes it away; using a tile does what its interaction says. */
export type InteractionTarget = { x: number; y: number } & (
  { use: "item" } | { use: "tile"; interaction: Interaction }
);

/**
 * Besides the cell the middle of their hitbox is in, a player stands on every
 * cell that holds at least this much of it, in pixels.
 */
const STAND_AREA = (HITBOX.width * HITBOX.height) / 4;

/** An item comes first. The tile below is used the next time. */
function targetIn(
  x: number,
  y: number,
  { hasItem, interaction }: InteractableCell,
): InteractionTarget | null {
  if (hasItem) return { x, y, use: "item" };
  if (interaction) return { x, y, use: "tile", interaction };
  return null;
}

/** The cells a run of pixels (the last one included) lies in, with how many pixels in each. */
function spans(first: number, last: number, tileSize: number) {
  const cells: { cell: number; pixels: number }[] = [];
  const lastCell = Math.floor(last / tileSize);
  for (let cell = Math.floor(first / tileSize); cell <= lastCell; cell++) {
    const from = Math.max(first, cell * tileSize);
    const to = Math.min(last, cell * tileSize + tileSize - 1);
    cells.push({ cell, pixels: to - from + 1 });
  }
  return cells;
}

/** A cell to look at, used by facing it or by standing on it. */
type Candidate = Position & { faced: boolean };

/**
 * The cells a player could interact with, in the order they count:
 *
 * 1. The cell ahead of the one they stand on. Looking diagonally also the two
 *    beside that corner, because walking along a wall diagonally is the same
 *    as facing it.
 * 2. The cell they stand on, the one the middle of their hitbox is in.
 * 3. The other cells in the row ahead that their hitbox would bump into going
 *    forward, so being a few pixels off still counts.
 * 4. The other cells holding enough of their hitbox, most first.
 *
 * The cells of the middle of the hitbox come before the ones it only reaches
 * into, so touching something beside never wins over what is straight ahead or
 * underfoot.
 */
function candidates(
  player: Position & { dir: Dir },
  tileSize: number,
): Candidate[] {
  const cell = cellAt(player, tileSize);
  const { dx, dy } = DIR_DELTA[player.dir];
  const { left, right, top, bottom } = hitboxArea(player);
  const ahead = { x: cell.x + dx, y: cell.y + dy };
  const faced: Position[] = [ahead];
  const besideAhead: Position[] = [];
  if (dx !== 0 && dy !== 0) {
    faced.push({ x: cell.x, y: ahead.y }, { x: ahead.x, y: cell.y });
  } else if (dy !== 0) {
    for (const { cell: x } of spans(left, right, tileSize)) {
      if (x !== cell.x) besideAhead.push({ x, y: ahead.y });
    }
  } else {
    for (const { cell: y } of spans(top, bottom, tileSize)) {
      if (y !== cell.y) besideAhead.push({ x: ahead.x, y });
    }
  }

  const standing: (Position & { area: number })[] = [];
  for (const row of spans(top, bottom, tileSize)) {
    for (const column of spans(left, right, tileSize)) {
      if (column.cell === cell.x && row.cell === cell.y) continue;
      const area = column.pixels * row.pixels;
      if (area >= STAND_AREA) {
        standing.push({ x: column.cell, y: row.cell, area });
      }
    }
  }
  standing.sort((a, b) => b.area - a.area);

  return [
    ...faced.map((c) => ({ ...c, faced: true })),
    { ...cell, faced: false },
    ...besideAhead.map((c) => ({ ...c, faced: true })),
    ...standing.map(({ x, y }) => ({ x, y, faced: false })),
  ];
}

/**
 * What a player would interact with right now. Used by the server to act and by
 * the client to show the indicator, so both always agree.
 *
 * A cell you can't walk on is used by facing it from the cell next to it, a
 * walkable one by standing on it; with a drawn hitbox, a cell that isn't
 * walkable can be stood on too, and then counts as well. Which comes first is
 * in `candidates`. In each cell, an item lying there comes before the tile's
 * own interaction.
 */
export function interactionTarget(
  player: { x: number; y: number; dir: Dir },
  tileSize: number,
  cellInfo: (x: number, y: number) => InteractableCell,
): InteractionTarget | null {
  for (const { x, y, faced } of candidates(player, tileSize)) {
    const info = cellInfo(x, y);
    if (faced && info.walkable) continue;
    const target = targetIn(x, y, info);
    if (target) return target;
  }
  return null;
}
