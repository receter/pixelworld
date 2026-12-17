import { type Cell, type Tile, tileKey } from "./GameClient.ts";

const SIDES = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];

/**
 * The cells whose top layer isn't drawn while the player stands on `start`: the
 * one above the player and all connected ones, if they have hideWhenUnder set.
 * Cells are connected by their sides, not by their corners.
 */
export function hiddenRoof(
  tiles: ReadonlyMap<string, Tile>,
  start: Cell,
): Set<string> {
  const hidden = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const { x, y } = stack.pop()!;
    const key = tileKey(x, y);
    if (hidden.has(key) || !tiles.get(key)?.top?.hideWhenUnder) continue;
    hidden.add(key);
    for (const [dx, dy] of SIDES) {
      stack.push({ x: x + dx, y: y + dy });
    }
  }
  return hidden;
}
