import { cellAt } from "./movement.ts";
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

/**
 * The cells next to a player in the direction they look. Looking diagonally also
 * includes the two beside that corner, because walking along a wall diagonally
 * is the same as facing it.
 */
function facedCells(cell: { x: number; y: number }, dir: Dir) {
  const { dx, dy } = DIR_DELTA[dir];
  const ahead = { x: cell.x + dx, y: cell.y + dy };
  if (dx === 0 || dy === 0) return [ahead];
  return [ahead, { x: cell.x, y: ahead.y }, { x: ahead.x, y: cell.y }];
}

/**
 * What a player would interact with right now. Used by the server to act and by
 * the client to show the indicator, so both always agree.
 *
 * A cell you can't walk on is used by facing it from the cell next to it, a
 * walkable one by standing on it. The one being faced wins when both are
 * possible. A player stands on the cell that the center of their hitbox is in;
 * with a drawn hitbox that can be one that isn't walkable, which then counts too.
 * In each cell, an item lying there comes before the tile's own interaction.
 */
export function interactionTarget(
  player: { x: number; y: number; dir: Dir },
  tileSize: number,
  cellInfo: (x: number, y: number) => InteractableCell,
): InteractionTarget | null {
  const cell = cellAt(player, tileSize);
  for (const { x, y } of facedCells(cell, player.dir)) {
    const faced = cellInfo(x, y);
    const target = faced.walkable ? null : targetIn(x, y, faced);
    if (target) return target;
  }
  return targetIn(cell.x, cell.y, cellInfo(cell.x, cell.y));
}
