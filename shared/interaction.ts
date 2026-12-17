import { cellAt } from "./movement.ts";
import { type Dir, DIR_DELTA, type Interaction } from "./protocol.ts";

interface InteractableTile {
  walkable: boolean;
  interaction: Interaction | null;
}

export interface InteractionTarget {
  x: number;
  y: number;
  interaction: Interaction;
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
 * A tile you can't walk on is used by facing it from the cell next to it, a
 * walkable one by standing on it. The one being faced wins when both are
 * possible. A player stands on the cell that the center of their hitbox is in;
 * with a drawn hitbox that can be one that isn't walkable, which then counts too.
 */
export function interactionTarget(
  player: { x: number; y: number; dir: Dir },
  tileSize: number,
  tileAt: (x: number, y: number) => InteractableTile | undefined,
): InteractionTarget | null {
  const cell = cellAt(player, tileSize);
  for (const { x, y } of facedCells(cell, player.dir)) {
    const faced = tileAt(x, y);
    if (faced?.interaction && !faced.walkable) {
      return { x, y, interaction: faced.interaction };
    }
  }
  const standing = tileAt(cell.x, cell.y);
  if (standing?.interaction) {
    return { ...cell, interaction: standing.interaction };
  }
  return null;
}
