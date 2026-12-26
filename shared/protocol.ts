// Messages exchanged over the WebSocket between browser and server.
// Imported by both sides, so keep this file free of runtime dependencies.

import type { Character } from "./characters.ts";
import type { TilePatch } from "./patch.ts";
import type { Access, PublicRole, Role } from "./worlds.ts";

export type Side = "up" | "down" | "left" | "right";

/** Where a player walks and looks. */
export type Dir = Side | "upLeft" | "upRight" | "downLeft" | "downRight";

export const DIR_DELTA: Record<Dir, { dx: number; dy: number }> = {
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
  upLeft: { dx: -1, dy: -1 },
  upRight: { dx: 1, dy: -1 },
  downLeft: { dx: -1, dy: 1 },
  downRight: { dx: 1, dy: 1 },
};

export function isDir(value: unknown): value is Dir {
  return typeof value === "string" && Object.hasOwn(DIR_DELTA, value);
}

/** The origin tile always exists and is always walkable: it is where everyone spawns. */
export const ORIGIN = { x: 0, y: 0 } as const;

export function isOrigin(x: number, y: number): boolean {
  return x === ORIGIN.x && y === ORIGIN.y;
}

/** Tile coordinates are limited so they stay safe integers everywhere. */
export const MAX_COORD = 1_000_000;

export const MAX_LIBRARY_NAME = 40;

/** The names players can choose when they sign up. */
export const PLAYER_NAME_PATTERN = /^[A-Za-z0-9_-]{3,16}$/;

export const MAX_ITEM_NAME = 40;

export const MAX_INTERACTION_TEXT = 160;
/** A profile picture is this many pixels wide and high; only a circle shows. */
export const AVATAR_SIZE = 32;

/**
 * What happens when a player interacts with a tile: a text for everyone, or a
 * portal that takes them to the origin of another world, see isPortalTarget.
 */
export type Interaction =
  | { kind: "text"; text: string }
  /**
   * To the origin of `world`, or with null back to where the player came
   * into this subworld from.
   */
  | { kind: "portal"; world: string | null };

export interface WorldInfo {
  name: string;
  tileSize: number;
  /** The owner of the overworld, also for its subworlds. */
  owner: string | null;
  isPublic: boolean;
  /** What everyone may do if it is public. */
  publicRole: PublicRole;
  /** What this player may do here. */
  access: Access;
}

/** A world a player may enter, for the list of worlds. */
export interface WorldSummary {
  name: string;
  owner: string | null;
  isPublic: boolean;
  /** Players in it and its subworlds right now. */
  online: number;
}

/** Someone given a right in a world, by the owner or an admin. */
export interface Member {
  name: string;
  role: Role;
}

/** How a player arrives in a world: from another overworld, or from the same. */
export type Arrival = "overworld" | "subworld";

/** A second layer of a tile, drawn above players. It doesn't affect walking. */
/** How many frames an animated layer can have, its pixels included. */
export const MAX_FRAMES = 12;
/** The speeds an animation can have, in frames per second. */
export const MIN_FPS = 1;
export const MAX_FPS = 24;
export const DEFAULT_FPS = 6;

/**
 * Makes a layer play its frames one after the other, starting with its own
 * pixels. Everyone sees the same frame, because it follows the clock.
 */
export interface Animation {
  fps: number;
  /** The frames after the layer's pixels, encoded like them; at most 11. */
  frames: string[];
}

export interface TopLayer {
  /** Like the tile's own pixels, but they can be (partly) transparent. */
  pixels: string;
  /**
   * Not drawn for a player standing under it, together with all the top layers
   * connected to it that have this set too.
   */
  hideWhenUnder: boolean;
  /** Null when the top layer doesn't move. */
  animation: Animation | null;
}

export interface TileData {
  x: number;
  y: number;
  /** Base64 of tileSize * tileSize RGBA bytes, row by row. */
  pixels: string;
  /** Of the bottom layer; the hitbox stays the same in all frames. */
  animation: Animation | null;
  walkable: boolean;
  /**
   * Base64 of a Hitbox. Null when the tile is walkable or blocks as a whole.
   */
  hitbox: string | null;
  /** Null when the tile isn't interactable. */
  interaction: Interaction | null;
  top: TopLayer | null;
}

/** A text shown in the world above a tile, for everyone at the same time. */
export interface WorldText {
  id: number;
  x: number;
  y: number;
  text: string;
  /** The player who triggered it, and who can close it early. */
  by: number;
}

/** The layers of a tile that can be painted. */
export type Layer = "bottom" | "top";

/** What the bottom layer consists of, with what belongs to it. */
type Ground = Pick<TileData, "pixels" | "animation" | "walkable" | "hitbox">;

/**
 * What a library tile holds: one layer, or the whole tile with both. Never the
 * interaction, which belongs to the place and not to how it looks.
 */
export type LibraryContent =
  | ({ layer: "bottom" } & Ground)
  | ({ layer: "top" } & TopLayer)
  | ({ layer: "whole" } & Ground & Pick<TileData, "top">);
export type LibraryKind = LibraryContent["layer"];

export type LibraryItem = LibraryContent & {
  id: number;
  name: string;
  createdBy: string | null;
};

/** Using a consumable makes it disappear, a pickup goes into the inventory. */
export const ITEM_KINDS = ["consumable", "pickup"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

/**
 * An item as it is drawn once and then placed many times. Placed items only
 * refer to it, so changing it changes all of them.
 */
export interface Item {
  id: number;
  name: string;
  kind: ItemKind;
  /** Like the pixels of a top layer: as large as a tile, and see-through. */
  pixels: string;
}

/** Where an item lies. There is at most one in each cell. */
export interface PlacedItem {
  x: number;
  y: number;
  itemId: number;
}

/** How many of an item a player carries. */
export interface InventoryEntry {
  itemId: number;
  count: number;
}

export interface PlayerState {
  id: number;
  name: string;
  /** In world pixels, unlike the cells of tiles and texts. See HITBOX. */
  x: number;
  y: number;
  dir: Dir;
  /** The profile picture, see AVATAR_SIZE. Null until they draw one. */
  avatar: string | null;
  /** What they look like in the world. */
  character: Character;
}

export type ClientMessage =
  | { t: "login"; name: string; password: string; world: string }
  | { t: "resume"; token: string; world: string }
  /** Log in with the Google account this browser just signed in to. */
  | { t: "google"; world: string }
  /** Create a player for that Google account, after `chooseName`. */
  | { t: "signup"; name: string; code: string; world: string }
  /** Add that Google account to the player who is logged in. */
  | { t: "connectGoogle" }
  | { t: "logout" }
  /** The own profile picture, AVATAR_SIZE² opaque RGBA pixels in base64. */
  | { t: "setAvatar"; pixels: string }
  /** Changes the profile picture that is there, see pixelRuns. */
  | { t: "patchAvatar"; runs: string }
  | { t: "setCharacter"; character: Character }
  /** Go to another world, where the player was last or at its origin. */
  | { t: "enterWorld"; world: string }
  /** Asks for a `worldMenu`. */
  | { t: "worldMenu" }
  /** A new overworld, owned by this player and private. They go there. */
  | { t: "createWorld"; name: string; tileSize: number }
  /** A subworld of the overworld the player is in: `name` is after the dot. */
  | { t: "createSubworld"; name: string }
  /** For the owner. */
  | { t: "setWorldAccess"; isPublic: boolean; publicRole: PublicRole }
  /** Gives a player a right in this overworld, or takes it with null. */
  | { t: "setMember"; name: string; role: Role | null }
  /** Sent several times per second, and whenever the direction changes. */
  | { t: "move"; x: number; y: number; dir: Dir }
  | { t: "face"; dir: Dir }
  /** The server works out the target from the player's position and facing. */
  | { t: "interact" }
  /** Closes the texts this player triggered. */
  | { t: "dismissTexts" }
  | {
      t: "setTile";
      x: number;
      y: number;
      pixels: string;
      animation: Animation | null;
      walkable: boolean;
      hitbox: string | null;
      interaction: Interaction | null;
      top: TopLayer | null;
    }
  | { t: "clearTile"; x: number; y: number }
  /** Changes a tile that is there, see shared/patch.ts. */
  | { t: "patchTile"; x: number; y: number; patch: TilePatch }
  /**
   * Adds a library tile, or overwrites the one with the id `replaces` if it
   * still exists and has the same name and layer.
   */
  | ({
      t: "librarySave";
      name: string;
      replaces: number | null;
    } & LibraryContent)
  /** The player put a library tile into a cell, see `usedTiles` in welcome. */
  | { t: "libraryUse"; id: number }
  /**
   * Moves a library tile in front of the one with the id `before`, or to the
   * end when that is null. The order is the same for everyone.
   */
  | { t: "libraryMove"; id: number; before: number | null }
  | { t: "libraryDelete"; id: number }
  /** Changes the item with this id, or creates one when it is null. */
  | ({ t: "itemSave"; id: number | null } & Omit<Item, "id">)
  | ({ t: "placeItem" } & PlacedItem)
  | { t: "removeItem"; x: number; y: number }
  /** Puts one of these where the player stands. */
  | { t: "dropItem"; itemId: number };

/** Why the server refused something. The client has a text for each language. */
export type ErrorCode =
  | "malformed"
  | "serverError"
  | "loginRequired"
  | "alreadyLoggedIn"
  | "wrongLogin"
  | "sessionExpired"
  | "unknownWorld"
  | "otherWindow"
  | "playerBlocked"
  | "signupClosed"
  | "wrongInviteCode"
  | "invalidName"
  | "nameTaken"
  | "googleExpired"
  | "googleTaken"
  | "googleAlreadyConnected"
  | "invalidTile"
  | "originFixed"
  | "invalidLibraryTile"
  | "invalidItem"
  | "invalidAvatar"
  | "noAccess"
  | "noRights"
  | "invalidWorldName"
  | "worldTaken"
  | "tooManyWorlds"
  | "portalOnly"
  | "unknownPlayer"
  | "cellOccupied";

export type ServerMessage =
  | { t: "authError"; error: ErrorCode }
  /** The Google account has no player yet. */
  | { t: "chooseName"; needsCode: boolean }
  | { t: "signupError"; error: ErrorCode }
  | { t: "googleConnected" }
  | {
      t: "welcome";
      token: string;
      you: PlayerState;
      /** Whether this player can log in with Google. */
      hasGoogle: boolean;
      /** And with a password: not if they signed up with Google. */
      hasPassword: boolean;
      /** When the player was created, in ms. */
      since: number;
      /** The profile picture, null until they draw one. */
      avatar: string | null;
      world: WorldInfo;
      /** Set when they came from another world, for the effect to show. */
      arrival: Arrival | null;
      tiles: TileData[];
      /** The newest come first, unless players moved them. */
      library: LibraryItem[];
      /** The ids of the library tiles this player has used, the last one last. */
      usedTiles: number[];
      items: Item[];
      placedItems: PlacedItem[];
      /** In the order the player first picked them up. */
      inventory: InventoryEntry[];
      players: PlayerState[];
      texts: WorldText[];
    }
  /** `by` is the player who made the edit; they receive it too, as confirmation. */
  | { t: "tile"; tile: TileData; by: number }
  | { t: "tileCleared"; x: number; y: number; by: number }
  /** What changed in a tile that was there; also confirms setTile then. */
  | { t: "tilePatched"; x: number; y: number; patch: TilePatch; by: number }
  /**
   * Answers a setTile or clearTile that wasn't applied, with what the cell
   * holds instead, to its sender only.
   */
  | {
      t: "editRefused";
      x: number;
      y: number;
      tile: TileData | null;
      error: ErrorCode;
    }
  /**
   * The player is on their way to another world; its welcome follows. Sent
   * first, as the welcome can take a while.
   */
  | { t: "travelling"; arrival: Arrival }
  | { t: "playerJoined"; player: PlayerState }
  | { t: "playerLeft"; id: number }
  | { t: "playerMoved"; id: number; x: number; y: number; dir: Dir }
  /** Server correction of your own position, e.g. after a rejected move. */
  | { t: "position"; x: number; y: number; dir: Dir }
  | { t: "textShown"; text: WorldText }
  | { t: "textHidden"; id: number }
  /** A new library tile, or a new version of one. */
  | { t: "librarySaved"; item: LibraryItem; by: number }
  /** All ids in their new order, after a libraryMove. */
  | { t: "libraryOrder"; ids: number[] }
  | { t: "libraryDeleted"; id: number }
  /** A new item, or a new version of one. */
  | { t: "itemSaved"; item: Item; by: number }
  | { t: "itemPlaced"; placed: PlacedItem; by: number }
  | { t: "itemRemoved"; x: number; y: number }
  /** The whole inventory, whenever it changes. */
  | { t: "inventory"; items: InventoryEntry[] }
  /** Someone in the world changed their profile picture. */
  | { t: "playerAvatar"; id: number; avatar: string }
  /** What changed in a profile picture, see pixelRuns. */
  | { t: "playerAvatarPatched"; id: number; runs: string }
  | { t: "playerCharacter"; id: number; character: Character }
  /** What this player may do here, or the world's settings, changed. */
  | { t: "worldInfo"; world: WorldInfo }
  | {
      t: "worldMenu";
      /** The overworlds this player may enter. */
      worlds: WorldSummary[];
      /** The subworlds of the overworld they are in. */
      subworlds: WorldSummary[];
      /** Who has which right here; only for the owner and admins. */
      members: Member[] | null;
    }
  | { t: "error"; error: ErrorCode }
  | { t: "kicked"; error: ErrorCode };
