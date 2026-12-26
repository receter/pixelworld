import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Character } from "../shared/characters.ts";
import type { InteractableCell } from "../shared/interaction.ts";
import { type Hitbox, solidPart } from "../shared/movement.ts";
import type {
  Animation,
  Dir,
  Interaction,
  InventoryEntry,
  Item,
  ItemKind,
  LibraryItem,
  LibraryKind,
  Member,
  PlacedItem,
  TileData,
  TopLayer,
} from "../shared/protocol.ts";
import type { PublicRole, Role } from "../shared/worlds.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  name          TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT    NOT NULL,
  created_at    INTEGER NOT NULL,
  google_id     TEXT,
  blocked_at    INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS worlds (
  id          INTEGER PRIMARY KEY,
  name        TEXT    NOT NULL UNIQUE,
  tile_size   INTEGER NOT NULL,
  owner_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  is_public   INTEGER NOT NULL DEFAULT 0,
  public_role TEXT    NOT NULL DEFAULT 'player',
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  INTEGER
);

-- Rights in an overworld, which count for its subworlds too.
CREATE TABLE IF NOT EXISTS world_members (
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role     TEXT    NOT NULL,
  added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (world_id, user_id)
);

-- Where a player stood when they took a portal into a subworld, for its way
-- back. One row per player and subworld.
CREATE TABLE IF NOT EXISTS subworld_entries (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  world_id   INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  from_world INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  pixel_x    INTEGER NOT NULL,
  pixel_y    INTEGER NOT NULL,
  dir        TEXT    NOT NULL,
  PRIMARY KEY (user_id, world_id)
);

CREATE TABLE IF NOT EXISTS tiles (
  world_id    INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  x           INTEGER NOT NULL,
  y           INTEGER NOT NULL,
  pixels      BLOB    NOT NULL,
  walkable    INTEGER NOT NULL,
  interaction TEXT,
  updated_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at  INTEGER NOT NULL,
  top_pixels  BLOB,
  top_hide    INTEGER,
  hitbox      BLOB,
  frames      BLOB,
  fps         INTEGER,
  top_frames  BLOB,
  top_fps     INTEGER,
  PRIMARY KEY (world_id, x, y)
);

CREATE TABLE IF NOT EXISTS library (
  id         INTEGER PRIMARY KEY,
  world_id   INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  pixels     BLOB    NOT NULL,
  walkable   INTEGER NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  top_hide   INTEGER,
  hitbox     BLOB,
  layer      TEXT    NOT NULL DEFAULT 'bottom',
  frames     BLOB,
  fps        INTEGER,
  above_pixels BLOB,
  above_frames BLOB,
  above_fps    INTEGER,
  position     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS library_uses (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  library_id INTEGER NOT NULL REFERENCES library(id) ON DELETE CASCADE,
  used_at    INTEGER NOT NULL,
  PRIMARY KEY (user_id, library_id)
);

CREATE TABLE IF NOT EXISTS items (
  id         INTEGER PRIMARY KEY,
  world_id   INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  kind       TEXT    NOT NULL,
  pixels     BLOB    NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS placed_items (
  world_id  INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  x         INTEGER NOT NULL,
  y         INTEGER NOT NULL,
  item_id   INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  placed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  placed_at INTEGER NOT NULL,
  PRIMARY KEY (world_id, x, y)
);

CREATE TABLE IF NOT EXISTS inventory (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  item_id  INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  count    INTEGER NOT NULL,
  PRIMARY KEY (user_id, world_id, item_id)
);

CREATE TABLE IF NOT EXISTS positions (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  world_id INTEGER NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  x        INTEGER NOT NULL,
  y        INTEGER NOT NULL,
  dir      TEXT    NOT NULL,
  pixel_x  INTEGER,
  pixel_y  INTEGER,
  PRIMARY KEY (user_id, world_id)
);
`;

const ROOT = path.resolve(import.meta.dirname, "..");
export const DB_FILE =
  process.env.DB_FILE ?? path.join(ROOT, "data", "pixelworld.db");

const USER_COLUMNS =
  "id, name, password_hash, created_at, google_id, blocked_at, avatar, character";
const LIBRARY_COLUMNS =
  "l.id, l.name, l.layer, l.pixels, l.frames, l.fps, l.walkable, l.hitbox, l.top_hide, l.above_pixels, l.above_frames, l.above_fps, u.name AS created_by_name";
const TILE_COLUMNS =
  "x, y, pixels, frames, fps, walkable, hitbox, interaction, top_pixels, top_hide, top_frames, top_fps";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface UserRow {
  id: number;
  name: string;
  /** Empty for players who signed up with Google, so no password matches. */
  password_hash: string;
  created_at: number;
  google_id: string | null;
  /** Null unless the player is blocked. */
  blocked_at: number | null;
  /** The profile picture, null until they draw one. */
  avatar: Uint8Array | null;
  /** One of CHARACTERS, null until they choose one. */
  character: string | null;
}

export interface WorldRow {
  id: number;
  name: string;
  tile_size: number;
  /** Only overworlds have one; subworlds go by theirs. */
  owner_id: number | null;
  is_public: number;
  public_role: PublicRole;
}

export interface EntryRow {
  from_world: number;
  pixel_x: number;
  pixel_y: number;
  dir: string;
}

const WORLD_COLUMNS = "id, name, tile_size, owner_id, is_public, public_role";

/** A tile's top layer with its pixels as bytes. */
/** An Animation with its frames after the first one after another, as bytes. */
export interface StoredAnimation {
  fps: number;
  frames: Uint8Array;
}

export interface StoredTop {
  pixels: Uint8Array;
  hideWhenUnder: boolean;
  animation: StoredAnimation | null;
}

export interface StoredTile {
  x: number;
  y: number;
  pixels: Uint8Array;
  animation: StoredAnimation | null;
  walkable: boolean;
  hitbox: Uint8Array | null;
  interaction: Interaction | null;
  top: StoredTop | null;
}

type StoredGround = Pick<
  StoredTile,
  "pixels" | "animation" | "walkable" | "hitbox"
>;

/** What a library tile holds, with its pixels as bytes. See LibraryContent. */
export type StoredLibraryContent =
  | ({ layer: "bottom" } & StoredGround)
  | ({ layer: "top" } & StoredTop)
  | ({ layer: "whole" } & StoredGround & Pick<StoredTile, "top">);

/** Both are null when there is no top layer; top_fps without animation. */
interface TopColumns {
  top_pixels: Uint8Array | null;
  top_hide: number | null;
  top_frames: Uint8Array | null;
  top_fps: number | null;
}

/** An animation, null in both without one. See StoredAnimation. */
interface AnimationColumns {
  frames: Uint8Array | null;
  fps: number | null;
}

interface TileRow extends TopColumns, AnimationColumns {
  x: number;
  y: number;
  pixels: Uint8Array;
  walkable: number;
  hitbox: Uint8Array | null;
  /** JSON of an Interaction. */
  interaction: string | null;
}

interface LibraryRow extends AnimationColumns {
  id: number;
  name: string;
  layer: LibraryKind;
  pixels: Uint8Array;
  /** Walkable and hitbox aren't used by a top layer. */
  walkable: number;
  hitbox: Uint8Array | null;
  /** Of the top layer, whether it is on its own or part of a whole tile. */
  top_hide: number | null;
  /**
   * The top layer of a whole tile. Not called top_pixels as in tiles, which is
   * how splitLibraryTiles recognizes databases from before the kinds.
   */
  above_pixels: Uint8Array | null;
  above_frames: Uint8Array | null;
  above_fps: number | null;
  created_by_name: string | null;
}

/** An item with its pixels as bytes. */
export type StoredItem = Omit<Item, "pixels"> & { pixels: Uint8Array };

interface PositionRow {
  /** The cell. */
  x: number;
  y: number;
  dir: Dir;
  /** The exact position. Null if it was saved when players moved by cells. */
  pixel_x: number | null;
  pixel_y: number | null;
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
    // The timeout is for the commands that write while the server is running.
    this.db.exec(
      "PRAGMA busy_timeout = 2000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;",
    );
    this.db.exec(SCHEMA);
    this.addMissingColumn("tiles", "interaction", "TEXT");
    this.addMissingColumn("tiles", "top_pixels", "BLOB");
    for (const table of ["tiles", "library"]) {
      this.addMissingColumn(table, "top_hide", "INTEGER");
      this.addMissingColumn(table, "hitbox", "BLOB");
    }
    this.addMissingColumn("library", "layer", "TEXT NOT NULL DEFAULT 'bottom'");
    for (const [table, columns] of [
      ["tiles", ["frames", "fps", "top_frames", "top_fps"]],
      [
        "library",
        ["frames", "fps", "above_pixels", "above_frames", "above_fps"],
      ],
    ] as const) {
      for (const column of columns) {
        this.addMissingColumn(
          table,
          column,
          column.endsWith("fps") ? "INTEGER" : "BLOB",
        );
      }
    }
    this.splitLibraryTiles();
    this.addMissingColumn("library", "position", "INTEGER NOT NULL DEFAULT 0");
    // Ids go up, so this is the order they were created in.
    this.db.exec("UPDATE library SET position = id WHERE position = 0");
    this.addMissingColumn("positions", "pixel_x", "INTEGER");
    this.addMissingColumn("positions", "pixel_y", "INTEGER");
    this.addMissingColumn("users", "google_id", "TEXT");
    this.addMissingColumn("users", "blocked_at", "INTEGER");
    this.addMissingColumn("users", "avatar", "BLOB");
    this.addMissingColumn("users", "character", "TEXT");
    this.addMissingColumn(
      "worlds",
      "owner_id",
      "INTEGER REFERENCES users(id) ON DELETE SET NULL",
    );
    this.addMissingColumn("worlds", "is_public", "INTEGER NOT NULL DEFAULT 0");
    this.addMissingColumn(
      "worlds",
      "public_role",
      "TEXT NOT NULL DEFAULT 'player'",
    );
    this.addMissingColumn("worlds", "created_at", "INTEGER");
    this.addMissingColumn(
      "worlds",
      "created_by",
      "INTEGER REFERENCES users(id) ON DELETE SET NULL",
    );
    // Subworlds share their overworld's library.
    this.db.exec(`
      UPDATE library SET world_id = (
        SELECT o.id FROM worlds s JOIN worlds o
          ON s.name LIKE o.name || '.%' AND o.name NOT LIKE '%.%'
        WHERE s.id = library.world_id)
      WHERE world_id IN (SELECT id FROM worlds WHERE name LIKE '%.%')`);
    this.db.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS users_google_id ON users (google_id)",
    );
  }

  private hasColumn(table: string, column: string): boolean {
    return (
      this.db
        .prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = ?")
        .get(table, column) !== undefined
    );
  }

  /** CREATE TABLE IF NOT EXISTS leaves older databases without newer columns. */
  private addMissingColumn(table: string, column: string, type: string) {
    if (!this.hasColumn(table, column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }

  /** Library tiles used to hold both layers. Makes two tiles out of those. */
  private splitLibraryTiles() {
    if (!this.hasColumn("library", "top_pixels")) return;
    this.db.exec(`
      BEGIN;
      INSERT INTO library
        (world_id, name, layer, pixels, walkable, top_hide, created_by, created_at)
      SELECT world_id, name, 'top', top_pixels, 1, top_hide, created_by, created_at
        FROM library WHERE top_pixels IS NOT NULL;
      UPDATE library SET top_hide = NULL WHERE layer = 'bottom';
      ALTER TABLE library DROP COLUMN top_pixels;
      COMMIT;
    `);
  }

  close() {
    this.db.close();
  }

  // Users and sessions

  findUserByName(name: string): UserRow | undefined {
    return this.db
      .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE name = ?`)
      .get(name) as UserRow | undefined;
  }

  findUser(userId: number): UserRow | undefined {
    return this.db
      .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`)
      .get(userId) as UserRow | undefined;
  }

  findUserByGoogleId(googleId: string): UserRow | undefined {
    return this.db
      .prepare(`SELECT ${USER_COLUMNS} FROM users WHERE google_id = ?`)
      .get(googleId) as UserRow | undefined;
  }

  createGoogleUser(name: string, googleId: string) {
    this.db
      .prepare(
        "INSERT INTO users (name, password_hash, google_id, created_at) VALUES (?, '', ?, ?)",
      )
      .run(name, googleId, Date.now());
  }

  setAvatar(userId: number, pixels: Buffer) {
    this.db
      .prepare("UPDATE users SET avatar = ? WHERE id = ?")
      .run(pixels, userId);
  }

  setCharacter(userId: number, character: Character) {
    this.db
      .prepare("UPDATE users SET character = ? WHERE id = ?")
      .run(character, userId);
  }

  /** Returns false when the player already has a Google account. */
  connectGoogle(userId: number, googleId: string): boolean {
    const result = this.db
      .prepare(
        "UPDATE users SET google_id = ? WHERE id = ? AND google_id IS NULL",
      )
      .run(googleId, userId);
    return Number(result.changes) > 0;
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

  /** Whether the player still exists and isn't blocked. */
  isActiveUser(userId: number): boolean {
    return (
      this.db
        .prepare("SELECT 1 FROM users WHERE id = ? AND blocked_at IS NULL")
        .get(userId) !== undefined
    );
  }

  setBlocked(userId: number, blocked: boolean) {
    this.db
      .prepare("UPDATE users SET blocked_at = ? WHERE id = ?")
      .run(blocked ? Date.now() : null, userId);
    this.db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
  }

  /**
   * Sessions, positions and rights go too; tiles stay, without a link to the
   * player. Their worlds go to `heir`, or have no owner without one.
   */
  deleteUser(userId: number, heir: number | null) {
    this.db.exec("BEGIN");
    try {
      if (heir !== null && heir !== userId) {
        this.db
          .prepare("UPDATE worlds SET owner_id = ? WHERE owner_id = ?")
          .run(heir, userId);
      }
      this.db.prepare("DELETE FROM users WHERE id = ?").run(userId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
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
        `SELECT ${USER_COLUMNS} FROM users WHERE id =
           (SELECT user_id FROM sessions WHERE token = ? AND created_at > ?)`,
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
      .prepare(`SELECT ${WORLD_COLUMNS} FROM worlds WHERE name = ?`)
      .get(name) as WorldRow | undefined;
  }

  findWorldById(id: number): WorldRow | undefined {
    return this.db
      .prepare(`SELECT ${WORLD_COLUMNS} FROM worlds WHERE id = ?`)
      .get(id) as WorldRow | undefined;
  }

  /** Where a player came into a subworld from, through a portal. */
  getEntry(userId: number, worldId: number): EntryRow | undefined {
    return this.db
      .prepare(
        `SELECT from_world, pixel_x, pixel_y, dir FROM subworld_entries
         WHERE user_id = ? AND world_id = ?`,
      )
      .get(userId, worldId) as EntryRow | undefined;
  }

  saveEntry(userId: number, worldId: number, entry: EntryRow) {
    this.db
      .prepare(
        `INSERT INTO subworld_entries
           (user_id, world_id, from_world, pixel_x, pixel_y, dir)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, world_id) DO UPDATE SET
           from_world = excluded.from_world, pixel_x = excluded.pixel_x,
           pixel_y = excluded.pixel_y, dir = excluded.dir`,
      )
      .run(
        userId,
        worldId,
        entry.from_world,
        entry.pixel_x,
        entry.pixel_y,
        entry.dir,
      );
  }

  /** Subworlds have no owner of their own. */
  createWorld(
    name: string,
    tileSize: number,
    ownerId: number | null,
    createdBy: number | null,
  ): number {
    const result = this.db
      .prepare(
        `INSERT INTO worlds (name, tile_size, owner_id, created_by, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(name, tileSize, ownerId, createdBy, Date.now());
    return Number(result.lastInsertRowid);
  }

  /** How many worlds and subworlds this player created after `since`. */
  countWorldsCreated(userId: number, since: number): number {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM worlds WHERE created_by = ? AND created_at > ?",
      )
      .get(userId, since) as { count: number };
    return row.count;
  }

  setWorldAccess(worldId: number, isPublic: boolean, publicRole: PublicRole) {
    this.db
      .prepare("UPDATE worlds SET is_public = ?, public_role = ? WHERE id = ?")
      .run(isPublic ? 1 : 0, publicRole, worldId);
  }

  setWorldOwner(worldId: number, ownerId: number) {
    this.db
      .prepare("UPDATE worlds SET owner_id = ? WHERE id = ?")
      .run(ownerId, worldId);
  }

  userName(userId: number | null): string | null {
    if (userId === null) return null;
    const row = this.db
      .prepare("SELECT name FROM users WHERE id = ?")
      .get(userId) as { name: string } | undefined;
    return row?.name ?? null;
  }

  /**
   * The overworlds a player may enter: their own, those where they have a
   * right other than blocked, and public ones where they have none. The same
   * rules as GameServer.accessFor.
   */
  listEnterable(userId: number): WorldRow[] {
    return this.db
      .prepare(
        `SELECT w.id, w.name, w.tile_size, w.owner_id, w.is_public, w.public_role
         FROM worlds w
         LEFT JOIN world_members m ON m.world_id = w.id AND m.user_id = ?
         WHERE w.name NOT LIKE '%.%' AND (
           w.owner_id IS ? OR
           (m.role IS NULL AND w.is_public = 1) OR
           (m.role IS NOT NULL AND m.role != 'blocked'))
         ORDER BY w.name`,
      )
      .all(userId, userId) as unknown as WorldRow[];
  }

  listSubworlds(overworld: string): WorldRow[] {
    return this.db
      .prepare(
        `SELECT ${WORLD_COLUMNS} FROM worlds WHERE name LIKE ? || '.%' ORDER BY name`,
      )
      .all(overworld) as unknown as WorldRow[];
  }

  // Rights in worlds

  getRole(worldId: number, userId: number): Role | undefined {
    const row = this.db
      .prepare(
        "SELECT role FROM world_members WHERE world_id = ? AND user_id = ?",
      )
      .get(worldId, userId) as { role: Role } | undefined;
    return row?.role;
  }

  listMembers(worldId: number): Member[] {
    return this.db
      .prepare(
        `SELECT u.name, m.role FROM world_members m JOIN users u ON u.id = m.user_id
         WHERE m.world_id = ? ORDER BY u.name COLLATE NOCASE`,
      )
      .all(worldId) as unknown as Member[];
  }

  /** Null takes the right away. */
  setRole(worldId: number, userId: number, role: Role | null, by: number) {
    if (role === null) {
      this.db
        .prepare("DELETE FROM world_members WHERE world_id = ? AND user_id = ?")
        .run(worldId, userId);
      return;
    }
    this.db
      .prepare(
        `INSERT INTO world_members (world_id, user_id, role, added_by, added_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (world_id, user_id) DO UPDATE SET role = excluded.role`,
      )
      .run(worldId, userId, role, by, Date.now());
  }

  // Tiles

  listTiles(worldId: number): TileData[] {
    const rows = this.db
      .prepare(
        `SELECT ${TILE_COLUMNS}
         FROM tiles WHERE world_id = ?`,
      )
      .all(worldId) as unknown as TileRow[];
    return rows.map(tileData);
  }

  /** The tile with its pixels as bytes, as upsertTile takes it. */
  getStoredTile(worldId: number, x: number, y: number): StoredTile | null {
    const row = this.db
      .prepare(
        `SELECT ${TILE_COLUMNS} FROM tiles WHERE world_id = ? AND x = ? AND y = ?`,
      )
      .get(worldId, x, y) as TileRow | undefined;
    if (!row) return null;
    const animation = (frames: Uint8Array | null, fps: number | null) =>
      fps === null ? null : { fps, frames: frames ?? new Uint8Array() };
    return {
      x: row.x,
      y: row.y,
      pixels: row.pixels,
      animation: animation(row.frames, row.fps),
      walkable: row.walkable === 1,
      hitbox: row.hitbox,
      interaction: parseInteraction(row.interaction),
      top: row.top_pixels && {
        pixels: row.top_pixels,
        hideWhenUnder: row.top_hide === 1,
        animation: animation(row.top_frames, row.top_fps),
      },
    };
  }

  getTile(worldId: number, x: number, y: number): TileData | null {
    const row = this.db
      .prepare(
        `SELECT ${TILE_COLUMNS}
         FROM tiles WHERE world_id = ? AND x = ? AND y = ?`,
      )
      .get(worldId, x, y) as TileRow | undefined;
    return row ? tileData(row) : null;
  }

  /** What blocks players in a cell. */
  solidAt(worldId: number, x: number, y: number): boolean | Hitbox {
    const row = this.db
      .prepare(
        "SELECT walkable, hitbox FROM tiles WHERE world_id = ? AND x = ? AND y = ?",
      )
      .get(worldId, x, y) as Pick<TileRow, "walkable" | "hitbox"> | undefined;
    return solidPart(
      row && { walkable: row.walkable === 1, hitbox: row.hitbox },
    );
  }

  /** What a cell offers to interact with. */
  getCellRules(worldId: number, x: number, y: number): InteractableCell {
    const tile = this.db
      .prepare(
        "SELECT walkable, interaction FROM tiles WHERE world_id = ? AND x = ? AND y = ?",
      )
      .get(worldId, x, y) as
      Pick<TileRow, "walkable" | "interaction"> | undefined;
    const item = this.db
      .prepare(
        "SELECT 1 FROM placed_items WHERE world_id = ? AND x = ? AND y = ?",
      )
      .get(worldId, x, y);
    return {
      walkable: tile?.walkable === 1,
      interaction: parseInteraction(tile?.interaction ?? null),
      hasItem: item !== undefined,
    };
  }

  upsertTile(worldId: number, tile: StoredTile, userId: number | null) {
    const { x, y, pixels, animation, walkable, hitbox, interaction, top } =
      tile;
    this.db
      .prepare(
        `INSERT INTO tiles
           (world_id, x, y, pixels, frames, fps, walkable, hitbox, interaction,
            top_pixels, top_hide, top_frames, top_fps, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (world_id, x, y) DO UPDATE SET
           pixels = excluded.pixels,
           frames = excluded.frames,
           fps = excluded.fps,
           walkable = excluded.walkable,
           hitbox = excluded.hitbox,
           interaction = excluded.interaction,
           top_pixels = excluded.top_pixels,
           top_hide = excluded.top_hide,
           top_frames = excluded.top_frames,
           top_fps = excluded.top_fps,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`,
      )
      .run(
        worldId,
        x,
        y,
        pixels,
        ...animationColumns(animation),
        walkable ? 1 : 0,
        hitbox,
        interaction && JSON.stringify(interaction),
        ...topColumns(top),
        userId,
        Date.now(),
      );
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

  /** The newest come first, unless players moved them. */
  listLibrary(worldId: number): LibraryItem[] {
    const rows = this.db
      .prepare(
        `SELECT ${LIBRARY_COLUMNS}
         FROM library l
         LEFT JOIN users u ON u.id = l.created_by
         WHERE l.world_id = ?
         ORDER BY l.position DESC, l.id DESC`,
      )
      .all(worldId) as unknown as LibraryRow[];
    return rows.map(libraryItemFromRow);
  }

  /** The ids in the order of listLibrary. */
  libraryOrder(worldId: number): number[] {
    const rows = this.db
      .prepare(
        `SELECT id FROM library WHERE world_id = ?
         ORDER BY position DESC, id DESC`,
      )
      .all(worldId) as { id: number }[];
    return rows.map(({ id }) => id);
  }

  /**
   * Moves a tile in front of the one with the id `before`, or to the end when
   * that is null. Does nothing if one of them isn't in this library.
   */
  moveLibraryItem(worldId: number, id: number, before: number | null) {
    const order = this.libraryOrder(worldId);
    const rest = order.filter((other) => other !== id);
    const index = before === null ? rest.length : rest.indexOf(before);
    if (rest.length === order.length || index < 0) return;
    rest.splice(index, 0, id);
    const update = this.db.prepare(
      "UPDATE library SET position = ? WHERE id = ?",
    );
    this.db.exec("BEGIN");
    try {
      rest.forEach((other, i) => update.run(rest.length - i, other));
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /**
   * Overwrites the tile with the id `replaces` if it has this name. That can
   * change its kind, but not its place.
   * Otherwise adds a new one, in front of the others.
   */
  saveLibraryItem(
    worldId: number,
    name: string,
    content: StoredLibraryContent,
    userId: number,
    replaces: number | null,
  ): LibraryItem {
    const { layer, pixels, animation } = content;
    const ground = content.layer === "top" ? null : content;
    const above = content.layer === "whole" ? content.top : null;
    const top = content.layer === "top" ? content : above;
    const [abovePixels, , aboveFrames, aboveFps] = topColumns(above);
    const values = [
      pixels,
      ...animationColumns(animation),
      ground?.walkable === false ? 0 : 1,
      ground?.hitbox ?? null,
      top && (top.hideWhenUnder ? 1 : 0),
      abovePixels,
      aboveFrames,
      aboveFps,
      userId,
      Date.now(),
    ];
    const updated = this.db
      .prepare(
        `UPDATE library SET pixels = ?, frames = ?, fps = ?, walkable = ?,
           hitbox = ?, top_hide = ?, above_pixels = ?, above_frames = ?,
           above_fps = ?, created_by = ?, created_at = ?, layer = ?
         WHERE id = ? AND world_id = ? AND name = ?`,
      )
      .run(...values, layer, replaces, worldId, name);
    let id: number | bigint | null = replaces;
    if (Number(updated.changes) === 0) {
      id = this.db
        .prepare(
          `INSERT INTO library
             (pixels, frames, fps, walkable, hitbox, top_hide, above_pixels,
              above_frames, above_fps, created_by, created_at, world_id, name,
              layer, position)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
             (SELECT COALESCE(MAX(position), 0) + 1 FROM library
              WHERE world_id = ?))`,
        )
        .run(...values, worldId, name, layer, worldId).lastInsertRowid;
    }
    const row = this.db
      .prepare(
        `SELECT ${LIBRARY_COLUMNS}
         FROM library l LEFT JOIN users u ON u.id = l.created_by
         WHERE l.id = ?`,
      )
      .get(id) as unknown as LibraryRow;
    return libraryItemFromRow(row);
  }

  /** The library tiles the player has used, the last one last. */
  listUsedLibraryItems(worldId: number, userId: number): number[] {
    const rows = this.db
      .prepare(
        `SELECT l.id FROM library_uses uses
         JOIN library l ON l.id = uses.library_id
         WHERE l.world_id = ? AND uses.user_id = ?
         ORDER BY uses.used_at, l.id`,
      )
      .all(worldId, userId) as { id: number }[];
    return rows.map(({ id }) => id);
  }

  /** Remembers when the player last used a tile. Ignores unknown tiles. */
  useLibraryItem(worldId: number, id: number, userId: number) {
    this.db
      .prepare(
        `INSERT INTO library_uses (user_id, library_id, used_at)
         SELECT ?, id, ? FROM library WHERE world_id = ? AND id = ?
         ON CONFLICT (user_id, library_id) DO UPDATE SET
           used_at = excluded.used_at`,
      )
      .run(userId, Date.now(), worldId, id);
  }

  deleteLibraryItem(worldId: number, id: number): boolean {
    const result = this.db
      .prepare("DELETE FROM library WHERE world_id = ? AND id = ?")
      .run(worldId, id);
    return Number(result.changes) > 0;
  }

  // Items

  /** The ones created last come first. */
  listItems(worldId: number): Item[] {
    const rows = this.db
      .prepare(
        "SELECT id, name, kind, pixels FROM items WHERE world_id = ? ORDER BY id DESC",
      )
      .all(worldId) as unknown as StoredItem[];
    return rows.map(({ id, name, kind, pixels }) => ({
      id,
      name,
      kind,
      pixels: toBase64(pixels),
    }));
  }

  hasItem(worldId: number, id: number): boolean {
    return (
      this.db
        .prepare("SELECT 1 FROM items WHERE world_id = ? AND id = ?")
        .get(worldId, id) !== undefined
    );
  }

  /** Returns the id of the new item. */
  createItem(
    worldId: number,
    name: string,
    kind: ItemKind,
    pixels: Uint8Array,
    userId: number,
  ): number {
    const result = this.db
      .prepare(
        `INSERT INTO items (world_id, name, kind, pixels, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(worldId, name, kind, pixels, userId, Date.now());
    return Number(result.lastInsertRowid);
  }

  updateItem(worldId: number, item: StoredItem, userId: number) {
    this.db
      .prepare(
        `UPDATE items SET name = ?, kind = ?, pixels = ?, updated_by = ?,
           updated_at = ?
         WHERE world_id = ? AND id = ?`,
      )
      .run(
        item.name,
        item.kind,
        item.pixels,
        userId,
        Date.now(),
        worldId,
        item.id,
      );
  }

  listPlacedItems(worldId: number): PlacedItem[] {
    return this.db
      .prepare(
        "SELECT x, y, item_id AS itemId FROM placed_items WHERE world_id = ?",
      )
      .all(worldId) as unknown as PlacedItem[];
  }

  /** Returns false when there already is an item in this cell. */
  placeItem(worldId: number, placed: PlacedItem, userId: number): boolean {
    const result = this.db
      .prepare(
        `INSERT INTO placed_items
           (world_id, x, y, item_id, placed_by, placed_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (world_id, x, y) DO NOTHING`,
      )
      .run(worldId, placed.x, placed.y, placed.itemId, userId, Date.now());
    return Number(result.changes) > 0;
  }

  getItemKind(worldId: number, id: number): ItemKind | undefined {
    const row = this.db
      .prepare("SELECT kind FROM items WHERE world_id = ? AND id = ?")
      .get(worldId, id) as { kind: ItemKind } | undefined;
    return row?.kind;
  }

  /** Removes the item lying in a cell and returns its id. */
  takeItem(worldId: number, x: number, y: number): number | undefined {
    const row = this.db
      .prepare(
        `DELETE FROM placed_items WHERE world_id = ? AND x = ? AND y = ?
         RETURNING item_id`,
      )
      .get(worldId, x, y) as { item_id: number } | undefined;
    return row?.item_id;
  }

  /** Returns false when there was none. */
  removeItem(worldId: number, x: number, y: number): boolean {
    const result = this.db
      .prepare(
        "DELETE FROM placed_items WHERE world_id = ? AND x = ? AND y = ?",
      )
      .run(worldId, x, y);
    return Number(result.changes) > 0;
  }

  // Inventory

  getInventory(userId: number, worldId: number): InventoryEntry[] {
    return this.db
      .prepare(
        `SELECT item_id AS itemId, count FROM inventory
         WHERE user_id = ? AND world_id = ? ORDER BY rowid`,
      )
      .all(userId, worldId) as unknown as InventoryEntry[];
  }

  addToInventory(userId: number, worldId: number, itemId: number) {
    this.db
      .prepare(
        `INSERT INTO inventory (user_id, world_id, item_id, count)
         VALUES (?, ?, ?, 1)
         ON CONFLICT (user_id, world_id, item_id) DO UPDATE SET
           count = count + 1`,
      )
      .run(userId, worldId, itemId);
  }

  /**
   * Moves one item from the player's inventory into a cell, unless they have
   * none or there already is an item in that cell.
   */
  dropItem(
    userId: number,
    worldId: number,
    itemId: number,
    { x, y }: { x: number; y: number },
  ): "dropped" | "notCarried" | "occupied" {
    const carried = this.db
      .prepare(
        `SELECT count FROM inventory
         WHERE user_id = ? AND world_id = ? AND item_id = ?`,
      )
      .get(userId, worldId, itemId);
    if (!carried) return "notCarried";
    if (!this.placeItem(worldId, { x, y, itemId }, userId)) return "occupied";
    const where = "WHERE user_id = ? AND world_id = ? AND item_id = ?";
    this.db
      .prepare(`UPDATE inventory SET count = count - 1 ${where}`)
      .run(userId, worldId, itemId);
    this.db
      .prepare(`DELETE FROM inventory ${where} AND count <= 0`)
      .run(userId, worldId, itemId);
    return "dropped";
  }

  // Player positions

  getPosition(userId: number, worldId: number): PositionRow | undefined {
    return this.db
      .prepare(
        `SELECT x, y, dir, pixel_x, pixel_y FROM positions
         WHERE user_id = ? AND world_id = ?`,
      )
      .get(userId, worldId) as PositionRow | undefined;
  }

  savePosition(userId: number, worldId: number, pos: PositionRow) {
    this.db
      .prepare(
        `INSERT INTO positions
           (user_id, world_id, x, y, dir, pixel_x, pixel_y)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, world_id) DO UPDATE SET
           x = excluded.x, y = excluded.y, dir = excluded.dir,
           pixel_x = excluded.pixel_x, pixel_y = excluded.pixel_y`,
      )
      .run(userId, worldId, pos.x, pos.y, pos.dir, pos.pixel_x, pos.pixel_y);
  }
}

function parseInteraction(json: string | null): Interaction | null {
  return json === null ? null : (JSON.parse(json) as Interaction);
}

function tileData(row: TileRow): TileData {
  return {
    x: row.x,
    y: row.y,
    pixels: toBase64(row.pixels),
    animation: animationFromColumns(row, row.pixels.length),
    walkable: row.walkable === 1,
    hitbox: row.hitbox && toBase64(row.hitbox),
    interaction: parseInteraction(row.interaction),
    top: topFromRow(row),
  };
}

function topFromRow(row: TopColumns): TopLayer | null {
  if (!row.top_pixels) return null;
  return {
    pixels: toBase64(row.top_pixels),
    hideWhenUnder: row.top_hide === 1,
    animation: animationFromColumns(
      { frames: row.top_frames, fps: row.top_fps },
      row.top_pixels.length,
    ),
  };
}

/** The values for top_pixels, top_hide, top_frames and top_fps. */
function topColumns(top: StoredTop | null) {
  return top
    ? ([
        top.pixels,
        top.hideWhenUnder ? 1 : 0,
        ...animationColumns(top.animation),
      ] as const)
    : ([null, null, null, null] as const);
}

/** Splits the frames into ones of `size` bytes, like the layer's pixels. */
function animationFromColumns(
  { frames, fps }: AnimationColumns,
  size: number,
): Animation | null {
  if (fps === null) return null;
  const bytes = frames ?? new Uint8Array();
  const list: string[] = [];
  for (let i = 0; i + size <= bytes.length; i += size) {
    list.push(toBase64(bytes.subarray(i, i + size)));
  }
  return { fps, frames: list };
}

/** The values for frames and fps. */
function animationColumns(animation: StoredAnimation | null) {
  return animation
    ? ([animation.frames, animation.fps] as const)
    : ([null, null] as const);
}

function libraryItemFromRow(row: LibraryRow): LibraryItem {
  const item = {
    id: row.id,
    name: row.name,
    pixels: toBase64(row.pixels),
    animation: animationFromColumns(row, row.pixels.length),
    createdBy: row.created_by_name,
  };
  if (row.layer === "top") {
    return { ...item, layer: "top", hideWhenUnder: row.top_hide === 1 };
  }
  const ground = {
    ...item,
    walkable: row.walkable === 1,
    hitbox: row.hitbox && toBase64(row.hitbox),
  };
  if (row.layer === "bottom") return { ...ground, layer: "bottom" };
  const top = topFromRow({
    top_pixels: row.above_pixels,
    top_hide: row.top_hide,
    top_frames: row.above_frames,
    top_fps: row.above_fps,
  });
  return { ...ground, layer: "whole", top };
}
