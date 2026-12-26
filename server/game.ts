import type { WebSocket } from "ws";

import { DEFAULT_CHARACTER, isCharacter } from "../shared/characters.ts";
import {
  type InteractionTarget,
  interactionTarget,
} from "../shared/interaction.ts";
import {
  canMove,
  cellAt,
  cellCenter,
  fitsAt,
  type Hitbox,
  hitboxLength,
  RUN_SPEED,
  type SolidAt,
} from "../shared/movement.ts";
import {
  applyPatch,
  applyRuns,
  type Codec,
  diffTile,
  type LayerState,
  pixelRuns,
  type TileState,
} from "../shared/patch.ts";
import {
  type Animation,
  type Arrival,
  AVATAR_SIZE,
  type ClientMessage,
  type Dir,
  type ErrorCode,
  type Interaction,
  isDir,
  isOrigin,
  ITEM_KINDS,
  type LibraryContent,
  MAX_COORD,
  MAX_FPS,
  MAX_FRAMES,
  MAX_INTERACTION_TEXT,
  MAX_ITEM_NAME,
  MAX_LIBRARY_NAME,
  MIN_FPS,
  ORIGIN,
  PLAYER_NAME_PATTERN,
  type PlayerState,
  type ServerMessage,
  type TopLayer,
  type WorldInfo,
  type WorldSummary,
  type WorldText,
} from "../shared/protocol.ts";
import {
  type Access,
  canAssign,
  canBuild,
  canManage,
  isPortalTarget,
  isSubworld,
  isWorldName,
  isWorldPart,
  MAIN_WORLD,
  overworldOf,
  ROLES,
  sameFamily,
  TILE_SIZES,
} from "../shared/worlds.ts";
import { isSameSecret, newSessionToken, verifyPassword } from "./auth.ts";
import type {
  Store,
  StoredAnimation,
  StoredLibraryContent,
  StoredTile,
  StoredTop,
  UserRow,
  WorldRow,
} from "./db.ts";
import type { GoogleAuth } from "./google.ts";
import { addOrigin } from "./seed.ts";

const AUTH_TIMEOUT_MS = 60_000;
const MAX_FAILED_LOGINS = 5;
// Movement token bucket in world pixels: short bursts are fine (network jitter),
// sustained speed is capped a bit above running around slanted things.
const MOVE_BURST = RUN_SPEED;
const MOVE_REFILL_PER_MS = (RUN_SPEED * 1.5) / 1000;
/** Players move many times per second, so positions aren't saved every time. */
const SAVE_POSITION_MS = 5000;
// Texts stay long enough to read: a base time plus some for every character.
const TEXT_BASE_MS = 3000;
const TEXT_MS_PER_CHARACTER = 60;

interface Client {
  ws: WebSocket;
  user?: { id: number; name: string };
  token?: string;
  /** Set when this browser just signed in with Google, see GoogleAuth. */
  googleTicket?: string;
  room?: Room;
  player?: PlayerState;
  /** What they may do in the world they are in. */
  access?: Access;
  moveBudget: number;
  moveBudgetAt: number;
  positionSavedAt: number;
  failedLogins: number;
}

class Room {
  /** As it was when the room opened: owner and rights can change since. */
  readonly world: WorldRow;
  readonly clients = new Set<Client>();
  /** Texts showing right now, by id. */
  private readonly texts = new Map<
    number,
    { text: WorldText; timer: NodeJS.Timeout }
  >();
  private lastTextId = 0;

  constructor(world: WorldRow) {
    this.world = world;
  }

  broadcast(message: ServerMessage, except?: Client) {
    const data = JSON.stringify(message);
    for (const client of this.clients) {
      if (client !== except) sendRaw(client.ws, data);
    }
  }

  visibleTexts(): WorldText[] {
    return [...this.texts.values()].map(({ text }) => text);
  }

  /** Shows a text above a tile for everyone, replacing one already there. */
  showText(x: number, y: number, content: string, by: number) {
    this.hideTexts((text) => text.x === x && text.y === y);
    const id = ++this.lastTextId;
    const text: WorldText = { id, x, y, text: content, by };
    const duration = TEXT_BASE_MS + TEXT_MS_PER_CHARACTER * content.length;
    const timer = setTimeout(
      () => this.hideTexts((other) => other.id === id),
      duration,
    );
    this.texts.set(id, { text, timer });
    this.broadcast({ t: "textShown", text });
  }

  hideTexts(matches: (text: WorldText) => boolean) {
    for (const [id, { text, timer }] of this.texts) {
      if (!matches(text)) continue;
      clearTimeout(timer);
      this.texts.delete(id);
      this.broadcast({ t: "textHidden", id });
    }
  }
}

function sendRaw(ws: WebSocket, data: string) {
  if (ws.readyState === ws.OPEN) ws.send(data);
}

function send(client: Client, message: ServerMessage) {
  sendRaw(client.ws, JSON.stringify(message));
}

const isCoord = (value: unknown): value is number =>
  Number.isInteger(value) && Math.abs(value as number) <= MAX_COORD;

const NODE_CODEC: Codec = {
  encode: (bytes) =>
    Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
      "base64",
    ),
  decode: (text) => Buffer.from(text, "base64"),
};

/** A layer's frames one by one, its pixels first. */
function layerState(
  pixels: Uint8Array,
  animation: StoredAnimation | null,
): LayerState {
  const frames = [pixels];
  const rest = animation?.frames ?? new Uint8Array();
  for (let i = 0; i + pixels.length <= rest.length; i += pixels.length) {
    frames.push(rest.subarray(i, i + pixels.length));
  }
  return { frames, fps: animation?.fps ?? null };
}

const storedLayer = ({ frames, fps }: LayerState) => ({
  pixels: frames[0],
  animation:
    fps === null ? null : { fps, frames: Buffer.concat(frames.slice(1)) },
});

function stateOf(tile: StoredTile): TileState {
  const { top } = tile;
  return {
    bottom: layerState(tile.pixels, tile.animation),
    top: top && {
      ...layerState(top.pixels, top.animation),
      hideWhenUnder: top.hideWhenUnder,
    },
    walkable: tile.walkable,
    hitbox: tile.hitbox,
    interaction: tile.interaction,
  };
}

function storedOf(x: number, y: number, state: TileState): StoredTile {
  const { top } = state;
  return {
    x,
    y,
    ...storedLayer(state.bottom),
    walkable: state.walkable,
    hitbox: state.hitbox,
    interaction: state.interaction,
    top: top && { ...storedLayer(top), hideWhenUnder: top.hideWhenUnder },
  };
}

/** Where a player stands in a world, in world pixels. */
type Spot = { x: number; y: number; dir: Dir };

/** How many worlds and subworlds a player may create in a while. */
const WORLD_LIMITS = [
  { count: 10, ms: 60 * 60 * 1000 },
  { count: 100, ms: 7 * 24 * 60 * 60 * 1000 },
];

/** Messages that change a world, for players who may build in it. */
const BUILDING = new Set<ClientMessage["t"]>([
  "setTile",
  "patchTile",
  "clearTile",
  "librarySave",
  "libraryMove",
  "libraryDelete",
  "itemSave",
  "placeItem",
  "removeItem",
]);

/**
 * Returns undefined when the value isn't a valid interaction (or null) for a
 * tile in the world `from`.
 */
function parseInteraction(
  value: unknown,
  from: string,
): Interaction | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") return undefined;
  const { kind, text, world } = value as Record<string, unknown>;
  if (kind === "text" && typeof text === "string") {
    return text.length <= MAX_INTERACTION_TEXT ? { kind, text } : undefined;
  }
  if (kind === "portal" && (world === null || typeof world === "string")) {
    return isPortalTarget(from, world) ? { kind, world } : undefined;
  }
  return undefined;
}

export class GameServer {
  private readonly store: Store;
  private readonly google: GoogleAuth;
  /** Empty: nobody can sign up. "open": everyone can. Otherwise the invite code. */
  private readonly signupCode: string;
  private readonly rooms = new Map<number, Room>();

  constructor(store: Store, google: GoogleAuth, signupCode: string) {
    this.store = store;
    this.google = google;
    this.signupCode = signupCode;
  }

  handleConnection(ws: WebSocket, googleTicket?: string) {
    const client: Client = {
      ws,
      googleTicket,
      moveBudget: MOVE_BURST,
      moveBudgetAt: Date.now(),
      positionSavedAt: 0,
      failedLogins: 0,
    };

    const authTimer = setTimeout(() => {
      if (!client.user) ws.close(4001, "Login timeout");
    }, AUTH_TIMEOUT_MS);

    ws.on("message", (data) => {
      let message: ClientMessage;
      try {
        message = JSON.parse(data.toString()) as ClientMessage;
      } catch {
        send(client, { t: "error", error: "malformed" });
        return;
      }
      try {
        this.handleMessage(client, message);
      } catch (error) {
        console.error("[game] failed to handle message", message.t, error);
        send(client, { t: "error", error: "serverError" });
      }
    });

    ws.on("close", () => {
      clearTimeout(authTimer);
      this.leave(client);
    });
  }

  private handleMessage(client: Client, message: ClientMessage) {
    if (typeof message !== "object" || message === null) return;

    if (!client.user || !client.room || !client.player) {
      if (message.t === "login") this.login(client, message);
      else if (message.t === "resume") this.resume(client, message);
      else if (message.t === "google") this.googleLogin(client, message);
      else if (message.t === "signup") this.signup(client, message);
      else send(client, { t: "authError", error: "loginRequired" });
      return;
    }

    if (!this.store.isActiveUser(client.user.id)) {
      this.removePlayer(client);
      return;
    }
    if (BUILDING.has(message.t) && !canBuild(client.access ?? null)) {
      if (
        message.t === "setTile" ||
        message.t === "patchTile" ||
        message.t === "clearTile"
      ) {
        this.refuseEdit(client, message.x, message.y, "noRights");
      } else {
        send(client, { t: "error", error: "noRights" });
      }
      return;
    }

    switch (message.t) {
      case "move":
        return this.move(client, message.x, message.y, message.dir);
      case "face":
        return this.face(client, message.dir);
      case "interact":
        return this.interact(client);
      case "dismissTexts":
        return client.room.hideTexts((text) => text.by === client.user!.id);
      case "setTile":
        return this.setTile(client, message);
      case "patchTile":
        return this.patchTile(client, message);
      case "clearTile":
        return this.clearTile(client, message.x, message.y);
      case "librarySave":
        return this.librarySave(client, message);
      case "libraryUse":
        return this.libraryUse(client, message.id);
      case "libraryMove":
        return this.libraryMove(client, message.id, message.before);
      case "libraryDelete":
        return this.libraryDelete(client, message.id);
      case "itemSave":
        return this.itemSave(client, message);
      case "placeItem":
        return this.placeItem(client, message);
      case "removeItem":
        return this.removeItem(client, message.x, message.y);
      case "dropItem":
        return this.dropItem(client, message.itemId);
      case "connectGoogle":
        return this.connectGoogle(client);
      case "setAvatar":
        return this.setAvatar(client, message.pixels);
      case "patchAvatar":
        return this.patchAvatar(client, message.runs);
      case "setCharacter":
        return this.setCharacter(client, message.character);
      case "enterWorld":
        return this.enterFromMenu(client, message.world);
      case "worldMenu":
        return this.sendWorldMenu(client);
      case "createWorld":
        return this.createWorld(client, message.name, message.tileSize);
      case "createSubworld":
        return this.createSubworld(client, message.name);
      case "setWorldAccess":
        return this.setWorldAccess(client, message);
      case "setMember":
        return this.setMember(client, message.name, message.role);
      case "logout":
        if (client.token) this.store.deleteSession(client.token);
        client.ws.close(1000, "Logged out");
        return;
      case "login":
      case "resume":
      case "google":
      case "signup":
        send(client, { t: "error", error: "alreadyLoggedIn" });
        return;
    }
  }

  // Authentication

  private login(
    client: Client,
    message: Extract<ClientMessage, { t: "login" }>,
  ) {
    const name = typeof message.name === "string" ? message.name.trim() : "";
    const password =
      typeof message.password === "string" ? message.password : "";
    const user = name ? this.store.findUserByName(name) : undefined;

    if (!user || !verifyPassword(password, user.password_hash)) {
      client.failedLogins++;
      send(client, { t: "authError", error: "wrongLogin" });
      if (client.failedLogins >= MAX_FAILED_LOGINS) {
        client.ws.close(4003, "Too many failed logins");
      }
      return;
    }

    this.startSession(client, user, message.world);
  }

  private startSession(client: Client, user: UserRow, world: unknown) {
    const token = newSessionToken();
    this.store.createSession(token, user.id);
    this.join(client, user, token, world);
  }

  private googleLogin(
    client: Client,
    message: Extract<ClientMessage, { t: "google" }>,
  ) {
    const googleId = this.requireGoogleId(client);
    if (!googleId) return;
    const user = this.store.findUserByGoogleId(googleId);
    if (user) {
      this.google.useUp(client.googleTicket!);
      this.startSession(client, user, message.world);
    } else if (!this.signupCode) {
      send(client, {
        t: "authError",
        error: "signupClosed",
      });
    } else {
      send(client, {
        t: "chooseName",
        needsCode: this.signupCode !== "open",
      });
    }
  }

  private signup(
    client: Client,
    message: Extract<ClientMessage, { t: "signup" }>,
  ) {
    const googleId = this.requireGoogleId(client);
    if (!googleId) return;
    const ticket = client.googleTicket!;
    const fail = (error: ErrorCode) =>
      send(client, { t: "signupError", error });

    let user = this.store.findUserByGoogleId(googleId);
    if (!user) {
      const name = typeof message.name === "string" ? message.name.trim() : "";
      const code = typeof message.code === "string" ? message.code.trim() : "";
      if (!this.signupCode) {
        return fail("signupClosed");
      }
      if (this.signupCode !== "open" && !isSameSecret(code, this.signupCode)) {
        this.google.countWrongCode(ticket);
        return fail("wrongInviteCode");
      }
      if (!PLAYER_NAME_PATTERN.test(name)) {
        return fail("invalidName");
      }
      if (this.store.findUserByName(name)) {
        return fail("nameTaken");
      }
      this.store.createGoogleUser(name, googleId);
      user = this.store.findUserByGoogleId(googleId)!;
      console.log(`[game] ${user.name} signed up with Google`);
    }
    this.google.useUp(ticket);
    this.startSession(client, user, message.world);
  }

  private requireGoogleId(client: Client): string | undefined {
    const googleId = this.google.googleIdFor(client.googleTicket);
    if (!googleId) {
      send(client, {
        t: "authError",
        error: "googleExpired",
      });
    }
    return googleId;
  }

  private connectGoogle(client: Client) {
    const fail = (error: ErrorCode) => send(client, { t: "error", error });
    const googleId = this.google.googleIdFor(client.googleTicket);
    if (!googleId) {
      return fail("googleExpired");
    }
    this.google.useUp(client.googleTicket!);
    const owner = this.store.findUserByGoogleId(googleId);
    if (owner && owner.id !== client.user!.id) {
      return fail("googleTaken");
    }
    if (!owner && !this.store.connectGoogle(client.user!.id, googleId)) {
      return fail("googleAlreadyConnected");
    }
    send(client, { t: "googleConnected" });
  }

  /** Only the own one. It is always opaque, whatever was sent. */
  private setAvatar(client: Client, pixels: unknown) {
    const bytes = typeof pixels === "string" && Buffer.from(pixels, "base64");
    if (!bytes || bytes.length !== AVATAR_SIZE * AVATAR_SIZE * 4) {
      send(client, { t: "error", error: "invalidAvatar" });
      return;
    }
    this.saveAvatar(client, bytes);
  }

  /** Only the own one, which must be there already. */
  private patchAvatar(client: Client, runs: unknown) {
    const { avatar } = client.player!;
    const before = avatar === null ? null : Buffer.from(avatar, "base64");
    const after =
      before &&
      typeof runs === "string" &&
      applyRuns(before, Buffer.from(runs, "base64"));
    if (!after) {
      send(client, { t: "error", error: "invalidAvatar" });
      return;
    }
    this.saveAvatar(client, Buffer.from(after));
  }

  /** The others get what changed, or the whole picture if it is new. */
  private saveAvatar(client: Client, bytes: Buffer) {
    for (let i = 3; i < bytes.length; i += 4) bytes[i] = 255;
    this.store.setAvatar(client.user!.id, bytes);
    const player = client.player!;
    const before = player.avatar && Buffer.from(player.avatar, "base64");
    player.avatar = bytes.toString("base64");
    const runs = before && pixelRuns(before, bytes);
    if (before && !runs) return;
    client.room!.broadcast(
      runs
        ? {
            t: "playerAvatarPatched",
            id: player.id,
            runs: NODE_CODEC.encode(runs),
          }
        : { t: "playerAvatar", id: player.id, avatar: player.avatar },
      client,
    );
  }

  private setCharacter(client: Client, character: unknown) {
    if (!isCharacter(character)) {
      send(client, { t: "error", error: "malformed" });
      return;
    }
    this.store.setCharacter(client.user!.id, character);
    const player = client.player!;
    player.character = character;
    client.room!.broadcast(
      { t: "playerCharacter", id: player.id, character },
      client,
    );
  }

  private resume(
    client: Client,
    message: Extract<ClientMessage, { t: "resume" }>,
  ) {
    const token = typeof message.token === "string" ? message.token : "";
    const user = token ? this.store.findSessionUser(token) : undefined;
    if (!user) {
      send(client, {
        t: "authError",
        error: "sessionExpired",
      });
      return;
    }
    this.join(client, user, token, message.world);
  }

  /**
   * Logs a player in, into the world they asked for if they may enter it, or
   * else into their home world.
   */
  private join(
    client: Client,
    user: UserRow,
    token: string,
    worldName: unknown,
  ) {
    if (user.blocked_at !== null) {
      this.store.deleteSession(token);
      send(client, { t: "authError", error: "playerBlocked" });
      return;
    }
    const asked = isWorldName(worldName)
      ? this.store.findWorld(worldName)
      : undefined;
    const askedAccess = asked && this.accessFor(user.id, asked);
    let target: { world: WorldRow; access: Access } | null = null;
    let notice: ErrorCode | null = asked ? "noAccess" : "unknownWorld";
    if (asked && askedAccess) {
      if (this.mayJoinDirectly(user.id, asked, askedAccess)) {
        target = { world: asked, access: askedAccess };
        notice = null;
      } else {
        // Its overworld, where the same rights count.
        target = { world: this.overworldRow(asked)!, access: askedAccess };
        notice = "portalOnly";
      }
    }
    target ??= this.homeFor(user.id);
    if (!target) {
      send(client, { t: "authError", error: "noAccess" });
      return;
    }

    // One connection per player, in all worlds: a new login replaces the old.
    for (const room of this.rooms.values()) {
      for (const other of room.clients) {
        if (other.user?.id !== user.id) continue;
        send(other, { t: "kicked", error: "otherWindow" });
        this.leave(other);
        other.ws.close(4002, "Replaced by a newer connection");
      }
    }

    client.user = { id: user.id, name: user.name };
    client.token = token;
    this.enter(client, target.world, target.access, null, null);
    if (notice) send(client, { t: "error", error: notice });
  }

  /**
   * Players only reach a subworld through its portals, so that its way back
   * knows where they came from. Who builds there may also go there directly,
   * and so may who came through a portal before, to log in again.
   */
  private mayJoinDirectly(userId: number, world: WorldRow, access: Access) {
    return (
      !isSubworld(world.name) ||
      canBuild(access) ||
      this.store.getEntry(userId, world.id) !== undefined
    );
  }

  /**
   * Where a player goes who can't be where they wanted: the main world, else
   * one of their own, else any they may enter, but never back into the
   * family of the world they are `leaving`.
   */
  private homeFor(userId: number, leaving?: string) {
    const main = this.store.findWorld(MAIN_WORLD);
    const enterable = this.store.listEnterable(userId);
    const candidates = [
      ...(main ? [main] : []),
      ...enterable.filter((world) => world.owner_id === userId),
      ...enterable,
    ];
    for (const world of candidates) {
      if (leaving && sameFamily(world.name, leaving)) continue;
      const access = this.accessFor(userId, world);
      if (access) return { world, access };
    }
    return null;
  }

  /**
   * Puts a player into a world, at a spot or where they were last, and tells
   * them everything about it and everyone there about them.
   */
  private enter(
    client: Client,
    world: WorldRow,
    access: Access,
    at: Spot | null,
    arrival: Arrival | null,
  ) {
    const user = this.store.findUser(client.user!.id)!;
    let room = this.rooms.get(world.id);
    if (!room) {
      room = new Room(world);
      this.rooms.set(world.id, room);
    }
    const position = at ?? this.startPosition(user.id, world);
    const player: PlayerState = {
      id: user.id,
      name: user.name,
      avatar: user.avatar && Buffer.from(user.avatar).toString("base64"),
      character: isCharacter(user.character)
        ? user.character
        : DEFAULT_CHARACTER,
      ...position,
    };
    client.room = room;
    client.player = player;
    client.access = access;
    client.moveBudget = MOVE_BURST;
    const library = this.libraryOf(room);

    send(client, {
      t: "welcome",
      token: client.token!,
      you: player,
      hasGoogle: user.google_id !== null,
      hasPassword: user.password_hash !== "",
      since: user.created_at,
      avatar: player.avatar,
      world: this.worldInfo(world, access),
      arrival,
      tiles: this.store.listTiles(world.id),
      library: this.store.listLibrary(library),
      usedTiles: this.store.listUsedLibraryItems(library, user.id),
      items: this.store.listItems(world.id),
      placedItems: this.store.listPlacedItems(world.id),
      inventory: this.store.getInventory(user.id, world.id),
      players: [...room.clients].flatMap((c) => (c.player ? [c.player] : [])),
      texts: room.visibleTexts(),
    });
    room.clients.add(client);
    room.broadcast({ t: "playerJoined", player }, client);
    console.log(`[game] ${user.name} joined ${world.name}`);
  }

  // Worlds

  /** What a player may do in a world, or null if they may not enter it. */
  private accessFor(userId: number, world: WorldRow): Access | null {
    const over = this.overworldRow(world);
    if (!over) return null;
    if (over.owner_id === userId) return "owner";
    const role = this.store.getRole(over.id, userId);
    if (role === "blocked") return null;
    if (role) return role;
    return over.is_public ? over.public_role : null;
  }

  /**
   * Owner and rights as they are now: subworlds go by their overworld, and a
   * room's row is only up to date in what never changes.
   */
  private overworldRow(world: WorldRow): WorldRow | undefined {
    return this.store.findWorld(overworldOf(world.name));
  }

  private worldInfo(world: WorldRow, access: Access): WorldInfo {
    const over = this.overworldRow(world) ?? world;
    return {
      name: world.name,
      tileSize: world.tile_size,
      owner: this.store.userName(over.owner_id),
      isPublic: over.is_public === 1,
      publicRole: over.public_role,
      access,
    };
  }

  /** Players in a world right now, and for an overworld in its subworlds. */
  private online(name: string) {
    let count = 0;
    for (const room of this.rooms.values()) {
      const world = room.world.name;
      const counts = isSubworld(name)
        ? world === name
        : overworldOf(world) === name;
      if (counts) count += room.clients.size;
    }
    return count;
  }

  private summary(world: WorldRow): WorldSummary {
    const over = this.overworldRow(world) ?? world;
    return {
      name: world.name,
      owner: this.store.userName(over.owner_id),
      isPublic: over.is_public === 1,
      online: this.online(world.name),
    };
  }

  private sendWorldMenu(client: Client) {
    const worlds = this.store
      .listEnterable(client.user!.id)
      .map((world) => this.summary(world));
    const over = this.overworldRow(client.room!.world)!;
    const subworlds = this.store
      .listSubworlds(over.name)
      .map((world) => this.summary(world));
    const members = canManage(client.access ?? null)
      ? this.store.listMembers(over.id)
      : null;
    send(client, { t: "worldMenu", worlds, subworlds, members });
  }

  /**
   * Takes a player to another world: to its origin, to a spot, or with null
   * to where they were last. Returns the world they arrived in.
   */
  private travel(
    client: Client,
    name: unknown,
    at: Spot | "origin" | null,
  ): WorldRow | null {
    const world = isWorldName(name) ? this.store.findWorld(name) : undefined;
    if (!world) {
      send(client, { t: "error", error: "unknownWorld" });
      return null;
    }
    const access = this.accessFor(client.user!.id, world);
    if (!access) {
      send(client, { t: "error", error: "noAccess" });
      return null;
    }
    const from = client.room!.world.name;
    const spot =
      at === "origin"
        ? { ...cellCenter(ORIGIN, world.tile_size), dir: client.player!.dir }
        : at;
    const arrival = sameFamily(from, world.name) ? "subworld" : "overworld";
    send(client, { t: "travelling", arrival });
    this.leave(client);
    this.enter(client, world, access, spot, arrival);
    return world;
  }

  /** To where they were last; subworlds as in `mayJoinDirectly`. */
  private enterFromMenu(client: Client, name: unknown) {
    const world = isWorldName(name) ? this.store.findWorld(name) : undefined;
    const access = world && this.accessFor(client.user!.id, world);
    if (
      world &&
      access &&
      !this.mayJoinDirectly(client.user!.id, world, access)
    ) {
      send(client, { t: "error", error: "portalOnly" });
      return;
    }
    this.travel(client, name, null);
  }

  /**
   * Through a subworld's way back: to where the player stood when they took
   * the portal in, or to the overworld's origin if that is unknown or
   * blocked now.
   */
  private goBack(client: Client) {
    const here = client.room!.world;
    if (!isSubworld(here.name)) return;
    const entry = this.store.getEntry(client.user!.id, here.id);
    const from = entry && this.store.findWorldById(entry.from_world);
    if (entry && from && sameFamily(from.name, here.name)) {
      const spot: Spot = {
        x: entry.pixel_x,
        y: entry.pixel_y,
        dir: isDir(entry.dir) ? entry.dir : "down",
      };
      const solidAt: SolidAt = (x, y) => this.store.solidAt(from.id, x, y);
      if (fitsAt(spot, from.tile_size, solidAt)) {
        this.travel(client, from.name, spot);
        return;
      }
    }
    this.travel(client, overworldOf(here.name), "origin");
  }

  private createWorld(client: Client, name: unknown, tileSize: unknown) {
    const size = TILE_SIZES.find((s) => s === tileSize);
    if (!isWorldPart(name) || !size) {
      send(client, { t: "error", error: "invalidWorldName" });
      return;
    }
    if (this.store.findWorld(name)) {
      send(client, { t: "error", error: "worldTaken" });
      return;
    }
    if (this.createdTooMany(client)) return;
    const id = this.store.createWorld(
      name,
      size,
      client.user!.id,
      client.user!.id,
    );
    addOrigin(this.store, id, size);
    console.log(`[game] ${client.user!.name} created ${name}`);
    this.travel(client, name, null);
  }

  /** Tells the player if they reached one of the WORLD_LIMITS. */
  private createdTooMany(client: Client): boolean {
    const now = Date.now();
    const reached = WORLD_LIMITS.some(
      ({ count, ms }) =>
        this.store.countWorldsCreated(client.user!.id, now - ms) >= count,
    );
    if (reached) send(client, { t: "error", error: "tooManyWorlds" });
    return reached;
  }

  /** In the overworld the player is in, with its tile size. */
  private createSubworld(client: Client, part: unknown) {
    if (!canManage(client.access ?? null)) {
      send(client, { t: "error", error: "noRights" });
      return;
    }
    const over = this.overworldRow(client.room!.world)!;
    const name = `${over.name}.${String(part)}`;
    if (!isWorldPart(part)) {
      send(client, { t: "error", error: "invalidWorldName" });
      return;
    }
    if (this.store.findWorld(name)) {
      send(client, { t: "error", error: "worldTaken" });
      return;
    }
    if (this.createdTooMany(client)) return;
    const id = this.store.createWorld(
      name,
      over.tile_size,
      null,
      client.user!.id,
    );
    addOrigin(this.store, id, over.tile_size);
    console.log(`[game] ${client.user!.name} created ${name}`);
    this.travel(client, name, null);
  }

  private setWorldAccess(
    client: Client,
    message: Extract<ClientMessage, { t: "setWorldAccess" }>,
  ) {
    if (client.access !== "owner") {
      send(client, { t: "error", error: "noRights" });
      return;
    }
    const over = this.overworldRow(client.room!.world)!;
    const publicRole = message.publicRole === "builder" ? "builder" : "player";
    if (over.name === MAIN_WORLD && message.isPublic !== true) {
      send(client, { t: "error", error: "noRights" });
      return;
    }
    this.store.setWorldAccess(over.id, message.isPublic === true, publicRole);
    this.recheck(over.name);
    this.sendWorldMenu(client);
  }

  /** Nobody changes the owner, and only the owner admins. */
  private setMember(client: Client, name: unknown, role: unknown) {
    const access = client.access ?? null;
    const target =
      typeof name === "string"
        ? this.store.findUserByName(name.trim())
        : undefined;
    const next =
      role === null ? null : (ROLES.find((r) => r === role) ?? undefined);
    if (!canManage(access) || next === undefined) {
      send(client, { t: "error", error: "noRights" });
      return;
    }
    if (!target) {
      send(client, { t: "error", error: "unknownPlayer" });
      return;
    }
    const over = this.overworldRow(client.room!.world)!;
    const current = this.store.getRole(over.id, target.id) ?? null;
    const allowed =
      target.id !== over.owner_id &&
      canAssign(access, current) &&
      canAssign(access, next);
    if (!allowed) {
      send(client, { t: "error", error: "noRights" });
      return;
    }
    this.store.setRole(over.id, target.id, next, client.user!.id);
    this.recheck(over.name);
    this.sendWorldMenu(client);
  }

  /**
   * After rights changed: tells everyone in the overworld and its subworlds
   * what they may do now, and sends away whoever may not stay.
   */
  private recheck(over: string) {
    for (const room of [...this.rooms.values()]) {
      if (overworldOf(room.world.name) !== over) continue;
      for (const client of [...room.clients]) {
        const access = this.accessFor(client.user!.id, room.world);
        if (!access) {
          this.sendAway(client);
          continue;
        }
        client.access = access;
        send(client, {
          t: "worldInfo",
          world: this.worldInfo(room.world, access),
        });
      }
    }
  }

  /** To their home world, or out of the game if there is none. */
  private sendAway(client: Client) {
    const home = this.homeFor(client.user!.id, client.room!.world.name);
    send(client, { t: "error", error: "noAccess" });
    if (home) {
      this.leave(client);
      this.enter(client, home.world, home.access, null, "overworld");
      return;
    }
    send(client, { t: "kicked", error: "noAccess" });
    this.leave(client);
    client.ws.close(4005, "No access");
  }

  private startPosition(userId: number, world: WorldRow) {
    const saved = this.store.getPosition(userId, world.id);
    const dir: Dir = saved && isDir(saved.dir) ? saved.dir : "down";
    if (saved && saved.pixel_x !== null && saved.pixel_y !== null) {
      return { x: saved.pixel_x, y: saved.pixel_y, dir };
    }
    return { ...cellCenter(saved ?? ORIGIN, world.tile_size), dir };
  }

  private savePosition(client: Client) {
    const { dir, id, x, y } = client.player!;
    const { world } = client.room!;
    client.positionSavedAt = Date.now();
    this.store.savePosition(id, world.id, {
      ...cellAt({ x, y }, world.tile_size),
      dir,
      pixel_x: x,
      pixel_y: y,
    });
  }

  /** Call before closing the database. */
  savePositions() {
    for (const room of this.rooms.values()) {
      for (const client of room.clients) {
        // A deleted player can still be connected for a moment.
        if (this.store.isActiveUser(client.user!.id)) this.savePosition(client);
      }
    }
  }

  /** Disconnects players who were blocked or deleted while playing. */
  removeInactivePlayers() {
    for (const room of this.rooms.values()) {
      for (const client of room.clients) {
        if (!this.store.isActiveUser(client.user!.id))
          this.removePlayer(client);
      }
    }
  }

  private removePlayer(client: Client) {
    send(client, { t: "kicked", error: "playerBlocked" });
    this.leave(client);
    client.ws.close(4004, "Player blocked or deleted");
  }

  private leave(client: Client) {
    const { room, player, user } = client;
    if (!room || !player || !user || !room.clients.has(client)) return;
    room.clients.delete(client);
    if (this.store.isActiveUser(user.id)) this.savePosition(client);
    room.broadcast({ t: "playerLeft", id: player.id });
    console.log(`[game] ${user.name} left ${room.world.name}`);
  }

  // Movement

  private move(client: Client, x: unknown, y: unknown, dir: unknown) {
    const room = client.room!;
    const player = client.player!;

    const now = Date.now();
    client.moveBudget = Math.min(
      MOVE_BURST,
      client.moveBudget + (now - client.moveBudgetAt) * MOVE_REFILL_PER_MS,
    );
    client.moveBudgetAt = now;

    const distance =
      Number.isInteger(x) && Number.isInteger(y)
        ? Math.hypot((x as number) - player.x, (y as number) - player.y)
        : Infinity;
    const to = { x: x as number, y: y as number };
    const valid =
      isDir(dir) &&
      distance <= client.moveBudget &&
      canMove(player, to, room.world.tile_size, this.solidCells(room));

    // Refused moves count too, because checking them takes time as well.
    if (distance <= client.moveBudget) client.moveBudget -= distance;
    if (!valid) {
      send(client, {
        t: "position",
        x: player.x,
        y: player.y,
        dir: player.dir,
      });
      return;
    }

    Object.assign(player, to, { dir });
    if (now - client.positionSavedAt > SAVE_POSITION_MS) {
      this.savePosition(client);
    }
    room.broadcast({ t: "playerMoved", id: player.id, ...to, dir }, client);
  }

  /** Checking one move looks at the same few cells again and again. */
  private solidCells(room: Room): SolidAt {
    const known = new Map<string, boolean | Hitbox>();
    return (x, y) => {
      const key = `${x},${y}`;
      let solid = known.get(key);
      if (solid === undefined) {
        solid = this.store.solidAt(room.world.id, x, y);
        known.set(key, solid);
      }
      return solid;
    };
  }

  private face(client: Client, dir: unknown) {
    const player = client.player!;
    if (!isDir(dir) || dir === player.dir) return;
    player.dir = dir;
    client.room!.broadcast(
      { t: "playerMoved", id: player.id, x: player.x, y: player.y, dir },
      client,
    );
  }

  private interact(client: Client) {
    const room = client.room!;
    const target = interactionTarget(
      client.player!,
      room.world.tile_size,
      (x, y) => this.store.getCellRules(room.world.id, x, y),
    );
    if (!target) return;
    if (target.use === "item") return this.useItem(client, target);
    if (target.interaction.kind === "portal") {
      const { world } = target.interaction;
      if (world === null) return this.goBack(client);
      if (!isPortalTarget(room.world.name, world)) return;
      const { x, y, dir } = client.player!;
      const arrived = this.travel(client, world, "origin");
      // For the way back out of the subworld.
      if (arrived && isSubworld(arrived.name) && arrived.id !== room.world.id) {
        this.store.saveEntry(client.user!.id, arrived.id, {
          from_world: room.world.id,
          pixel_x: x,
          pixel_y: y,
          dir,
        });
      }
      return;
    }
    const text = target.interaction.text.trim() || "...";
    room.showText(target.x, target.y, text, client.user!.id);
  }

  // Editing

  private decodePixels(room: Room, pixels: unknown): Buffer | undefined {
    if (typeof pixels !== "string") return undefined;
    const bytes = Buffer.from(pixels, "base64");
    const expected = room.world.tile_size * room.world.tile_size * 4;
    return bytes.length === expected ? bytes : undefined;
  }

  /** Returns undefined when the value isn't a valid hitbox (or null). */
  private parseHitbox(room: Room, value: unknown): Buffer | null | undefined {
    if (value === null || value === undefined) return null;
    if (typeof value !== "string") return undefined;
    const bytes = Buffer.from(value, "base64");
    const expected = hitboxLength(room.world.tile_size);
    return bytes.length === expected ? bytes : undefined;
  }

  /** Returns undefined when the value isn't a valid top layer (or null). */
  private parseTop(room: Room, value: unknown): StoredTop | null | undefined {
    if (value === null || value === undefined) return null;
    if (typeof value !== "object") return undefined;
    const { pixels, hideWhenUnder, animation } = value as Partial<TopLayer>;
    const bytes = this.decodePixels(room, pixels);
    const frames = this.parseAnimation(room, animation);
    if (!bytes || frames === undefined) return undefined;
    return {
      pixels: bytes,
      hideWhenUnder: hideWhenUnder === true,
      animation: frames,
    };
  }

  /** Undefined when invalid. Every frame is as large as the layer's pixels. */
  private parseAnimation(
    room: Room,
    value: unknown,
  ): StoredAnimation | null | undefined {
    if (value === null || value === undefined) return null;
    if (typeof value !== "object") return undefined;
    const { fps, frames } = value as Partial<Animation>;
    const speedOk = Number.isInteger(fps) && fps! >= MIN_FPS && fps! <= MAX_FPS;
    if (!speedOk || !Array.isArray(frames)) return undefined;
    if (frames.length > MAX_FRAMES - 1) return undefined;
    const decoded = frames.map((frame) => this.decodePixels(room, frame));
    if (decoded.some((frame) => !frame)) return undefined;
    return { fps: fps!, frames: Buffer.concat(decoded as Buffer[]) };
  }

  private setTile(
    client: Client,
    message: Extract<ClientMessage, { t: "setTile" }>,
  ) {
    const room = client.room!;
    const { x, y } = message;
    const pixels = this.decodePixels(room, message.pixels);
    const animation = this.parseAnimation(room, message.animation);
    const interaction = parseInteraction(message.interaction, room.world.name);
    const top = this.parseTop(room, message.top);
    const drawn = this.parseHitbox(room, message.hitbox);
    if (
      !isCoord(x) ||
      !isCoord(y) ||
      !pixels ||
      animation === undefined ||
      interaction === undefined ||
      top === undefined ||
      drawn === undefined
    ) {
      this.refuseEdit(client, x, y, "invalidTile");
      return;
    }
    const before = this.store.getStoredTile(room.world.id, x, y);
    const walkable = message.walkable === true;
    const tile = { x, y, pixels, animation, walkable, hitbox: drawn };
    this.saveTile(client, before, { ...tile, interaction, top });
  }

  /** Applies a change to a tile that is there. */
  private patchTile(
    client: Client,
    message: Extract<ClientMessage, { t: "patchTile" }>,
  ) {
    const room = client.room!;
    const { x, y } = message;
    const size = room.world.tile_size;
    const before =
      isCoord(x) && isCoord(y)
        ? this.store.getStoredTile(room.world.id, x, y)
        : null;
    const next =
      before &&
      applyPatch(stateOf(before), message.patch, NODE_CODEC, size * size * 4);
    const interaction =
      next && parseInteraction(next.interaction, room.world.name);
    const hitboxFits =
      !next?.hitbox || next.hitbox.length === hitboxLength(size);
    if (!before || !next || interaction === undefined || !hitboxFits) {
      this.refuseEdit(client, x, y, "invalidTile");
      return;
    }
    this.saveTile(
      client,
      before,
      storedOf(x as number, y as number, {
        ...next,
        interaction,
      }),
    );
  }

  /**
   * Stores a tile and tells everyone: a new one whole, a change to one that
   * was there as what changed, which the sender takes as confirmation.
   */
  private saveTile(
    client: Client,
    before: StoredTile | null,
    tile: StoredTile,
  ) {
    const room = client.room!;
    const { x, y } = tile;
    // The origin is the spawn point, so it must stay walkable.
    const walkable = isOrigin(x, y) || tile.walkable;
    const saved = { ...tile, walkable, hitbox: walkable ? null : tile.hitbox };
    this.store.upsertTile(room.world.id, saved, client.user!.id);
    const by = client.user!.id;
    if (!before) {
      room.broadcast({
        t: "tile",
        tile: this.store.getTile(room.world.id, x, y)!,
        by,
      });
      return;
    }
    const patch = diffTile(stateOf(before), stateOf(saved), NODE_CODEC);
    // Nothing changed: only the sender needs the answer.
    if (patch) room.broadcast({ t: "tilePatched", x, y, patch, by });
    else send(client, { t: "tilePatched", x, y, patch: {}, by });
  }

  /**
   * Tells the sender of an edit that wasn't applied what the cell holds, so
   * that their client stops waiting for it and shows the same as the others.
   */
  private refuseEdit(client: Client, x: unknown, y: unknown, error: ErrorCode) {
    if (!isCoord(x) || !isCoord(y)) {
      send(client, { t: "error", error });
      return;
    }
    const tile = this.store.getTile(client.room!.world.id, x, y);
    send(client, { t: "editRefused", x, y, tile, error });
  }

  private clearTile(client: Client, x: unknown, y: unknown) {
    const room = client.room!;
    if (!isCoord(x) || !isCoord(y)) return;
    if (isOrigin(x, y)) {
      this.refuseEdit(client, x, y, "originFixed");
      return;
    }
    this.store.deleteTile(room.world.id, x, y);
    room.broadcast({ t: "tileCleared", x, y, by: client.user!.id });
  }

  private parseLibraryContent(
    room: Room,
    message: LibraryContent,
  ): StoredLibraryContent | null {
    if (message.layer === "top") {
      const top = this.parseTop(room, message);
      return top ? { layer: "top", ...top } : null;
    }
    const pixels = this.decodePixels(room, message.pixels);
    const animation = this.parseAnimation(room, message.animation);
    const hitbox = this.parseHitbox(room, message.hitbox);
    if (!pixels || animation === undefined || hitbox === undefined) return null;
    const walkable = message.walkable === true;
    const ground = {
      pixels,
      animation,
      walkable,
      hitbox: walkable ? null : hitbox,
    };
    if (message.layer === "bottom") return { layer: "bottom", ...ground };
    if (message.layer !== "whole") return null;
    const top = this.parseTop(room, message.top);
    return top === undefined ? null : { layer: "whole", ...ground, top };
  }

  private librarySave(
    client: Client,
    message: Extract<ClientMessage, { t: "librarySave" }>,
  ) {
    const room = client.room!;
    const name = typeof message.name === "string" ? message.name.trim() : "";
    const content = this.parseLibraryContent(room, message);
    if (!name || name.length > MAX_LIBRARY_NAME || !content) {
      send(client, { t: "error", error: "invalidLibraryTile" });
      return;
    }
    const library = this.libraryOf(room);
    const item = this.store.saveLibraryItem(
      library,
      name,
      content,
      client.user!.id,
      Number.isInteger(message.replaces) ? message.replaces : null,
    );
    // Saving counts as using, so a double click puts this tile next.
    this.store.useLibraryItem(library, item.id, client.user!.id);
    this.broadcastFamily(room, {
      t: "librarySaved",
      item,
      by: client.user!.id,
    });
  }

  private libraryUse(client: Client, id: unknown) {
    if (!Number.isInteger(id)) return;
    const library = this.libraryOf(client.room!);
    this.store.useLibraryItem(library, id as number, client.user!.id);
  }

  private libraryMove(client: Client, id: unknown, before: unknown) {
    const room = client.room!;
    if (!Number.isInteger(id)) return;
    if (before !== null && !Number.isInteger(before)) return;
    const library = this.libraryOf(room);
    this.store.moveLibraryItem(library, id as number, before as number | null);
    // Also if it didn't move, because the player's client shows that it did.
    this.broadcastFamily(room, {
      t: "libraryOrder",
      ids: this.store.libraryOrder(library),
    });
  }

  private libraryDelete(client: Client, id: unknown) {
    const room = client.room!;
    if (!Number.isInteger(id)) return;
    if (this.store.deleteLibraryItem(this.libraryOf(room), id as number)) {
      this.broadcastFamily(room, { t: "libraryDeleted", id: id as number });
    }
  }

  /** The library belongs to the overworld: its subworlds share it. */
  private libraryOf(room: Room): number {
    return this.overworldRow(room.world)?.id ?? room.world.id;
  }

  /** To everyone in the room's overworld and its subworlds. */
  private broadcastFamily(room: Room, message: ServerMessage) {
    const over = overworldOf(room.world.name);
    for (const other of this.rooms.values()) {
      if (overworldOf(other.world.name) === over) other.broadcast(message);
    }
  }

  // Items

  private itemSave(
    client: Client,
    message: Extract<ClientMessage, { t: "itemSave" }>,
  ) {
    const worldId = client.room!.world.id;
    const userId = client.user!.id;
    const name = typeof message.name === "string" ? message.name.trim() : "";
    const kind = ITEM_KINDS.find((known) => known === message.kind);
    const pixels = this.decodePixels(client.room!, message.pixels);
    const exists =
      Number.isInteger(message.id) &&
      this.store.hasItem(worldId, message.id as number);
    if (
      !name ||
      name.length > MAX_ITEM_NAME ||
      !kind ||
      !pixels ||
      (message.id !== null && !exists)
    ) {
      send(client, { t: "error", error: "invalidItem" });
      return;
    }
    let id = message.id;
    if (id === null) {
      id = this.store.createItem(worldId, name, kind, pixels, userId);
    } else {
      this.store.updateItem(worldId, { id, name, kind, pixels }, userId);
    }
    const item = { id, name, kind, pixels: pixels.toString("base64") };
    client.room!.broadcast({ t: "itemSaved", item, by: userId });
  }

  /** Items can lie in every cell, also where nobody can walk. */
  private placeItem(
    client: Client,
    { x, y, itemId }: Extract<ClientMessage, { t: "placeItem" }>,
  ) {
    const { world } = client.room!;
    const userId = client.user!.id;
    const valid =
      isCoord(x) &&
      isCoord(y) &&
      Number.isInteger(itemId) &&
      this.store.hasItem(world.id, itemId);
    if (!valid) {
      send(client, { t: "error", error: "invalidItem" });
      return;
    }
    const placed = { x, y, itemId };
    if (!this.store.placeItem(world.id, placed, userId)) {
      send(client, { t: "error", error: "cellOccupied" });
      return;
    }
    client.room!.broadcast({ t: "itemPlaced", placed, by: userId });
  }

  private removeItem(client: Client, x: unknown, y: unknown) {
    const room = client.room!;
    if (!isCoord(x) || !isCoord(y)) return;
    if (this.store.removeItem(room.world.id, x, y)) {
      room.broadcast({ t: "itemRemoved", x, y });
    }
  }

  /** Consuming an item only takes it away, picking it up keeps it. */
  private useItem(client: Client, { x, y }: InteractionTarget) {
    const room = client.room!;
    const userId = client.user!.id;
    const itemId = this.store.takeItem(room.world.id, x, y);
    if (itemId === undefined) return;
    room.broadcast({ t: "itemRemoved", x, y });
    if (this.store.getItemKind(room.world.id, itemId) === "pickup") {
      this.store.addToInventory(userId, room.world.id, itemId);
      this.sendInventory(client);
    }
  }

  private dropItem(client: Client, itemId: unknown) {
    const { world } = client.room!;
    const userId = client.user!.id;
    if (!Number.isInteger(itemId)) return;
    // Where the player stands, so it can be picked up again right away.
    const cell = cellAt(client.player!, world.tile_size);
    const result = this.store.dropItem(
      userId,
      world.id,
      itemId as number,
      cell,
    );
    if (result === "occupied") {
      send(client, { t: "error", error: "cellOccupied" });
    } else if (result === "dropped") {
      const placed = { ...cell, itemId: itemId as number };
      client.room!.broadcast({ t: "itemPlaced", placed, by: userId });
      this.sendInventory(client);
    }
  }

  private sendInventory(client: Client) {
    const items = this.store.getInventory(
      client.user!.id,
      client.room!.world.id,
    );
    send(client, { t: "inventory", items });
  }
}
