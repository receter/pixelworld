// Messages exchanged over the WebSocket between browser and server.
// Imported by both sides, so keep this file free of runtime dependencies.

export type Dir = "up" | "down" | "left" | "right";

export const DIR_DELTA: Record<Dir, { dx: number; dy: number }> = {
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
};

export function isDir(value: unknown): value is Dir {
  return (
    value === "up" || value === "down" || value === "left" || value === "right"
  );
}

/** The origin tile always exists and is always walkable: it is where everyone spawns. */
export const ORIGIN = { x: 0, y: 0 } as const;

export function isOrigin(x: number, y: number): boolean {
  return x === ORIGIN.x && y === ORIGIN.y;
}

/** Tile coordinates are limited so they stay safe integers everywhere. */
export const MAX_COORD = 1_000_000;

export const MAX_LIBRARY_NAME = 40;

export interface WorldInfo {
  name: string;
  tileSize: number;
}

export interface TileData {
  x: number;
  y: number;
  /** Base64 of tileSize * tileSize RGBA bytes, row by row. */
  pixels: string;
  walkable: boolean;
}

export interface LibraryItem {
  id: number;
  name: string;
  pixels: string;
  walkable: boolean;
  createdBy: string | null;
}

export interface PlayerState {
  id: number;
  name: string;
  x: number;
  y: number;
  dir: Dir;
}

export type ClientMessage =
  | { t: "login"; name: string; password: string; world: string }
  | { t: "resume"; token: string; world: string }
  | { t: "logout" }
  | { t: "move"; x: number; y: number; dir: Dir }
  | { t: "face"; dir: Dir }
  | { t: "setTile"; x: number; y: number; pixels: string; walkable: boolean }
  | { t: "clearTile"; x: number; y: number }
  | { t: "librarySave"; name: string; pixels: string; walkable: boolean }
  | { t: "libraryDelete"; id: number };

export type ServerMessage =
  | { t: "authError"; message: string }
  | {
      t: "welcome";
      token: string;
      you: PlayerState;
      world: WorldInfo;
      tiles: TileData[];
      library: LibraryItem[];
      players: PlayerState[];
    }
  /** `by` is the player who made the edit; they receive it too, as confirmation. */
  | { t: "tile"; tile: TileData; by: number }
  | { t: "tileCleared"; x: number; y: number; by: number }
  | { t: "playerJoined"; player: PlayerState }
  | { t: "playerLeft"; id: number }
  | { t: "playerMoved"; id: number; x: number; y: number; dir: Dir }
  /** Server correction of your own position, e.g. after a rejected move. */
  | { t: "position"; x: number; y: number; dir: Dir }
  | { t: "libraryAdded"; item: LibraryItem }
  | { t: "libraryDeleted"; id: number }
  | { t: "error"; message: string }
  | { t: "kicked"; message: string };
