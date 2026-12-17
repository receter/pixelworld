// How players move and collide. Used by the client to move right away and by the
// server to check it, so both always agree.

export interface Position {
  x: number;
  y: number;
}

/**
 * The part of a player that bumps into things: an area around the feet, smaller
 * than the character. A player's position is its center, in world pixels.
 */
export const HITBOX = { width: 12, height: 8 } as const;

/** World pixels per second. */
export const WALK_SPEED = 160;
export const RUN_SPEED = 280;

/** The server refuses moves longer than this in one direction. */
export const MAX_MOVE = 64;

/** Whether nobody can enter a cell. */
export type IsSolid = (cellX: number, cellY: number) => boolean;

/** The cell a player stands on. */
export function cellAt({ x, y }: Position, tileSize: number): Position {
  return { x: Math.floor(x / tileSize), y: Math.floor(y / tileSize) };
}

export function cellCenter(cell: Position, tileSize: number): Position {
  const half = Math.floor(tileSize / 2);
  return { x: cell.x * tileSize + half, y: cell.y * tileSize + half };
}

/** The cells under the hitbox, from the first to the last in each direction. */
function cellsUnder({ x, y }: Position, tileSize: number) {
  const left = x - HITBOX.width / 2;
  const top = y - HITBOX.height / 2;
  return {
    x0: Math.floor(left / tileSize),
    y0: Math.floor(top / tileSize),
    x1: Math.floor((left + HITBOX.width - 1) / tileSize),
    y1: Math.floor((top + HITBOX.height - 1) / tileSize),
  };
}

/**
 * Whether a player can go from one position to the one next to it. Solid cells
 * the player is already in don't count: someone can make a tile solid while a
 * player stands on it, and then they have to be able to leave.
 */
export function canStep(
  from: Position,
  to: Position,
  tileSize: number,
  isSolid: IsSolid,
): boolean {
  const before = cellsUnder(from, tileSize);
  const after = cellsUnder(to, tileSize);
  for (let y = after.y0; y <= after.y1; y++) {
    for (let x = after.x0; x <= after.x1; x++) {
      const alreadyIn =
        x >= before.x0 && x <= before.x1 && y >= before.y0 && y <= before.y1;
      if (!alreadyIn && isSolid(x, y)) return false;
    }
  }
  return true;
}

/**
 * Whether there is a way from one position to another that never goes back. The
 * client reports its position whenever it changes direction, so every honest
 * move has one, also when sliding along a wall.
 */
export function canMove(
  from: Position,
  to: Position,
  tileSize: number,
  isSolid: IsSolid,
): boolean {
  const width = Math.abs(to.x - from.x);
  const height = Math.abs(to.y - from.y);
  if (width > MAX_MOVE || height > MAX_MOVE) return false;
  const signX = Math.sign(to.x - from.x);
  const signY = Math.sign(to.y - from.y);

  // Goes through the positions in between row by row; `reached` holds which ones
  // of the current row can be reached, and before that of the row above it.
  const reached: boolean[] = [];
  for (let j = 0; j <= height; j++) {
    for (let i = 0; i <= width; i++) {
      const here = { x: from.x + i * signX, y: from.y + j * signY };
      const besides = { x: here.x - signX, y: here.y };
      const above = { x: here.x, y: here.y - signY };
      reached[i] =
        (i === 0 && j === 0) ||
        (i > 0 &&
          reached[i - 1] &&
          canStep(besides, here, tileSize, isSolid)) ||
        (j > 0 && reached[i] && canStep(above, here, tileSize, isSolid));
    }
  }
  return reached[width];
}
