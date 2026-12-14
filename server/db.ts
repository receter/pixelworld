import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Dir, LibraryItem, TileData } from "../shared/protocol.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  name          TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS worlds (
  id        INTEGER PRIMARY KEY,
  name      TEXT    NOT NULL UNIQUE,
  tile_size INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tiles (
  world_id   INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  x          INTEGER NOT NULL,
  y          INTEGER NOT NULL,
  pixels     BLOB    NOT NULL,
  walkable   INTEGER NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (world_id, x, y)
);

CREATE TABLE IF NOT EXISTS library (
  id         INTEGER PRIMARY KEY,
  world_id   INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  pixels     BLOB    NOT NULL,
  walkable   INTEGER NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS positions (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  x        INTEGER NOT NULL,
  y        INTEGER NOT NULL,
  dir      TEXT    NOT NULL,
  PRIMARY KEY (user_id, world_id)
);
`;

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface UserRow {
  id: number;
  name: string;
  password_hash: string;
}

export interface WorldRow {
  id: number;
  name: string;
  tile_size: number;
}

interface TileRow {
  x: number;
  y: number;
  pixels: Uint8Array;
  walkable: number;
}

interface LibraryRow {
  id: number;
  name: string;
  pixels: Uint8Array;
  walkable: number;
  created_by_name: string | null;
}

interface PositionRow {
  x: number;
  y: number;
  dir: Dir;
}

const toBase64 = (bytes: Uint8Array) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
    "base64",
  );

/** All database access goes through here, as prepared statements. */
export class Store {
  readonly db: DatabaseSync;

  constructor(file: string) {
    if (file !== ":memory:") {
      fs.mkdirSync(path.dirname(file), { recursive: true });
    }
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
  }

  close() {
    this.db.close();
  }

  // Users and sessions

  findUserByName(name: string): UserRow | undefined {
    return this.db
      .prepare("SELECT id, name, password_hash FROM users WHERE name = ?")
      .get(name) as UserRow | undefined;
  }

  createUser(name: string, passwordHash: string): number {
    const result = this.db
      .prepare(
        "INSERT INTO users (name, password_hash, created_at) VALUES (?, ?, ?)",
      )
      .run(name, passwordHash, Date.now());
    return Number(result.lastInsertRowid);
  }

  setPassword(userId: number, passwordHash: string) {
    this.db
      .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .run(passwordHash, userId);
  }

  createSession(token: string, userId: number) {
    this.db
      .prepare(
        "INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)",
      )
      .run(token, userId, Date.now());
  }

  findSessionUser(token: string): UserRow | undefined {
    return this.db
      .prepare(
        `SELECT u.id, u.name, u.password_hash FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ? AND s.created_at > ?`,
      )
      .get(token, Date.now() - SESSION_TTL_MS) as UserRow | undefined;
  }

  deleteExpiredSessions() {
    this.db
      .prepare("DELETE FROM sessions WHERE created_at <= ?")
      .run(Date.now() - SESSION_TTL_MS);
  }

  deleteSession(token: string) {
    this.db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
  }

  // Worlds

  findWorld(name: string): WorldRow | undefined {
    return this.db
      .prepare("SELECT id, name, tile_size FROM worlds WHERE name = ?")
      .get(name) as WorldRow | undefined;
  }

  createWorld(name: string, tileSize: number): number {
    const result = this.db
      .prepare("INSERT INTO worlds (name, tile_size) VALUES (?, ?)")
      .run(name, tileSize);
    return Number(result.lastInsertRowid);
  }

  // Tiles

  listTiles(worldId: number): TileData[] {
    const rows = this.db
      .prepare("SELECT x, y, pixels, walkable FROM tiles WHERE world_id = ?")
      .all(worldId) as unknown as TileRow[];
    return rows.map((row) => ({
      x: row.x,
      y: row.y,
      pixels: toBase64(row.pixels),
      walkable: row.walkable === 1,
    }));
  }

  isWalkable(worldId: number, x: number, y: number): boolean {
    const row = this.db
      .prepare(
        "SELECT walkable FROM tiles WHERE world_id = ? AND x = ? AND y = ?",
      )
      .get(worldId, x, y) as { walkable: number } | undefined;
    return row?.walkable === 1;
  }

  upsertTile(
    worldId: number,
    x: number,
    y: number,
    pixels: Uint8Array,
    walkable: boolean,
    userId: number | null,
  ) {
    this.db
      .prepare(
        `INSERT INTO tiles (world_id, x, y, pixels, walkable, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (world_id, x, y) DO UPDATE SET
           pixels = excluded.pixels,
           walkable = excluded.walkable,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`,
      )
      .run(worldId, x, y, pixels, walkable ? 1 : 0, userId, Date.now());
  }

  deleteTile(worldId: number, x: number, y: number) {
    this.db
      .prepare("DELETE FROM tiles WHERE world_id = ? AND x = ? AND y = ?")
      .run(worldId, x, y);
  }

  hasTile(worldId: number, x: number, y: number): boolean {
    return (
      this.db
        .prepare("SELECT 1 FROM tiles WHERE world_id = ? AND x = ? AND y = ?")
        .get(worldId, x, y) !== undefined
    );
  }

  // Tile library

  listLibrary(worldId: number): LibraryItem[] {
    const rows = this.db
      .prepare(
        `SELECT l.id, l.name, l.pixels, l.walkable, u.name AS created_by_name
         FROM library l LEFT JOIN users u ON u.id = l.created_by
         WHERE l.world_id = ? ORDER BY l.id`,
      )
      .all(worldId) as unknown as LibraryRow[];
    return rows.map(libraryItemFromRow);
  }

  addLibraryItem(
    worldId: number,
    name: string,
    pixels: Uint8Array,
    walkable: boolean,
    userId: number,
  ): LibraryItem {
    const result = this.db
      .prepare(
        `INSERT INTO library (world_id, name, pixels, walkable, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(worldId, name, pixels, walkable ? 1 : 0, userId, Date.now());
    const row = this.db
      .prepare(
        `SELECT l.id, l.name, l.pixels, l.walkable, u.name AS created_by_name
         FROM library l LEFT JOIN users u ON u.id = l.created_by
         WHERE l.id = ?`,
      )
      .get(result.lastInsertRowid) as unknown as LibraryRow;
    return libraryItemFromRow(row);
  }

  deleteLibraryItem(worldId: number, id: number): boolean {
    const result = this.db
      .prepare("DELETE FROM library WHERE world_id = ? AND id = ?")
      .run(worldId, id);
    return Number(result.changes) > 0;
  }

  // Player positions

  getPosition(userId: number, worldId: number): PositionRow | undefined {
    return this.db
      .prepare(
        "SELECT x, y, dir FROM positions WHERE user_id = ? AND world_id = ?",
      )
      .get(userId, worldId) as PositionRow | undefined;
  }

  savePosition(userId: number, worldId: number, pos: PositionRow) {
    this.db
      .prepare(
        `INSERT INTO positions (user_id, world_id, x, y, dir) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (user_id, world_id) DO UPDATE SET
           x = excluded.x, y = excluded.y, dir = excluded.dir`,
      )
      .run(userId, worldId, pos.x, pos.y, pos.dir);
  }
}

function libraryItemFromRow(row: LibraryRow): LibraryItem {
  return {
    id: row.id,
    name: row.name,
    pixels: toBase64(row.pixels),
    walkable: row.walkable === 1,
    createdBy: row.created_by_name,
  };
}
