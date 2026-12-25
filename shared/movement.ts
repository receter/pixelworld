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

/**
 * World pixels per second: whole pixels per frame at 60 and 120 Hz, so the
 * world scrolls evenly behind a player the camera follows.
 */
export const WALK_SPEED = 120;
export const RUN_SPEED = 240;
/**
 * The speed on each axis when walking diagonally, as a part of the speed. A
 * little more than 1/√2 keeps the steps regular (1, 2, 1, 2 px at 60 Hz).
 */
export const DIAGONAL = 0.75;

/** The server refuses moves longer than this in one direction. */
export const MAX_MOVE = 64;

/**
 * Which pixels of a tile block players, one bit per pixel, row by row. Only
 * tiles that aren't walkable have one, and without it they block as a whole.
 */
export type Hitbox = ArrayLike<number>;

export const hitboxLength = (tileSize: number) =>
  Math.ceil((tileSize * tileSize) / 8);

export function isBlocked(
  hitbox: Hitbox,
  tileSize: number,
  x: number,
  y: number,
): boolean {
  const bit = y * tileSize + x;
  return ((hitbox[bit >> 3] >> (bit & 7)) & 1) === 1;
}

/** What blocks players in a cell: all of it (true), nothing, or some pixels. */
export type SolidAt = (cellX: number, cellY: number) => boolean | Hitbox;

/** The same for a tile, or for a cell without one. */
export function solidPart(
  tile: { walkable: boolean; hitbox: Hitbox | null } | undefined,
): boolean | Hitbox {
  if (!tile) return true;
  return tile.walkable ? false : (tile.hitbox ?? true);
}

/** The cell a player stands on. */
export function cellAt({ x, y }: Position, tileSize: number): Position {
  return { x: Math.floor(x / tileSize), y: Math.floor(y / tileSize) };
}

export function cellCenter(cell: Position, tileSize: number): Position {
  const half = Math.floor(tileSize / 2);
  return { x: cell.x * tileSize + half, y: cell.y * tileSize + half };
}

/** The world pixels under a player's hitbox; the last ones are included. */
export function hitboxArea({ x, y }: Position) {
  const left = x - HITBOX.width / 2;
  const top = y - HITBOX.height / 2;
  return {
    left,
    top,
    right: left + HITBOX.width - 1,
    bottom: top + HITBOX.height - 1,
  };
}

/** Whether a player at this position is on something solid in a cell. */
function touches(
  position: Position,
  cell: Position,
  tileSize: number,
  solid: boolean | Hitbox,
): boolean {
  if (solid === false) return false;
  const { left, top, right, bottom } = hitboxArea(position);
  // In pixels of the tile.
  const x0 = Math.max(0, left - cell.x * tileSize);
  const y0 = Math.max(0, top - cell.y * tileSize);
  const x1 = Math.min(tileSize - 1, right - cell.x * tileSize);
  const y1 = Math.min(tileSize - 1, bottom - cell.y * tileSize);
  if (solid === true) return x0 <= x1 && y0 <= y1;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (isBlocked(solid, tileSize, x, y)) return true;
    }
  }
  return false;
}

/**
 * Whether a player can go from one position to the one next to it. A cell whose
 * solid part the player is already on doesn't count: someone can make a tile
 * solid while a player stands on it, and then they have to be able to leave.
 */
export function canStep(
  from: Position,
  to: Position,
  tileSize: number,
  solidAt: SolidAt,
): boolean {
  const { left, top, right, bottom } = hitboxArea(to);
  const lastX = Math.floor(right / tileSize);
  const lastY = Math.floor(bottom / tileSize);
  for (let y = Math.floor(top / tileSize); y <= lastY; y++) {
    for (let x = Math.floor(left / tileSize); x <= lastX; x++) {
      const solid = solidAt(x, y);
      if (
        touches(to, { x, y }, tileSize, solid) &&
        !touches(from, { x, y }, tileSize, solid)
      ) {
        return false;
      }
    }
  }
  return true;
}

/** Whether a player at this position touches nothing solid. */
export function fitsAt(
  position: Position,
  tileSize: number,
  solidAt: SolidAt,
): boolean {
  const { left, top, right, bottom } = hitboxArea(position);
  const lastX = Math.floor(right / tileSize);
  const lastY = Math.floor(bottom / tileSize);
  for (let y = Math.floor(top / tileSize); y <= lastY; y++) {
    for (let x = Math.floor(left / tileSize); x <= lastX; x++) {
      if (touches(position, { x, y }, tileSize, solidAt(x, y))) return false;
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
  solidAt: SolidAt,
): boolean {
  const width = Math.abs(to.x - from.x);
  const height = Math.abs(to.y - from.y);
  if (width > MAX_MOVE || height > MAX_MOVE) return false;
  if (isFreeAround(from, to, tileSize, solidAt)) return true;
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
          canStep(besides, here, tileSize, solidAt)) ||
        (j > 0 && reached[i] && canStep(above, here, tileSize, solidAt));
    }
  }
  return reached[width];
}

/** The usual case, checked first because it is quick: nothing solid nearby. */
function isFreeAround(
  from: Position,
  to: Position,
  tileSize: number,
  solidAt: SolidAt,
): boolean {
  const a = hitboxArea(from);
  const b = hitboxArea(to);
  const lastX = Math.floor(Math.max(a.right, b.right) / tileSize);
  const lastY = Math.floor(Math.max(a.bottom, b.bottom) / tileSize);
  const firstX = Math.floor(Math.min(a.left, b.left) / tileSize);
  for (let y = Math.floor(Math.min(a.top, b.top) / tileSize); y <= lastY; y++) {
    for (let x = firstX; x <= lastX; x++) {
      if (solidAt(x, y) !== false) return false;
    }
  }
  return true;
}
