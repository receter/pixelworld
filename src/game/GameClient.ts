import { type Character, DEFAULT_CHARACTER } from "../../shared/characters.ts";
import {
  type InteractionTarget,
  interactionTarget,
} from "../../shared/interaction.ts";
import { cellAt, type Hitbox, solidPart } from "../../shared/movement.ts";
import { applyRuns, pixelRuns, type TileState } from "../../shared/patch.ts";
import {
  type Arrival,
  type ClientMessage,
  type Dir,
  type ErrorCode,
  type Interaction,
  type InventoryEntry,
  type Item,
  type ItemKind,
  type Layer,
  type LibraryItem,
  type LibraryKind,
  type PlacedItem,
  type PlayerState,
  type ServerMessage,
  type TileData,
  type TopLayer,
  type WorldInfo,
  type WorldText,
} from "../../shared/protocol.ts";
import {
  canBuild,
  isPortalTarget,
  isSubworld,
  type PublicRole,
  type Role,
  sameFamily,
} from "../../shared/worlds.ts";
import {
  type AnimationContent,
  decodeAnimation,
  encodeAnimation,
  framesOf,
} from "./animation.ts";
import { debugStats } from "./debugStats.ts";
import { readEditorMode } from "./editorMode.ts";
import { footLine, hitboxToPixels } from "./hitbox.ts";
import type { Pixels } from "./paint.ts";
import { decodePixels, encodePixels, pixelsToCanvas } from "./pixels.ts";
import {
  applyChange,
  bytesOf,
  type Change,
  changeBetween,
  CODEC,
  contentOf,
  pixelsOf,
  stateOf,
} from "./tileSync.ts";

export interface TopContent {
  pixels: Pixels;
  hideWhenUnder: boolean;
  animation: AnimationContent | null;
}

/** A layer as it is drawn: one canvas per frame, see `canvasAt`. */
interface Drawn {
  /** The first frame. */
  canvas: HTMLCanvasElement;
  canvases: HTMLCanvasElement[];
}

export interface Tile extends Drawn {
  x: number;
  y: number;
  pixels: Pixels;
  /** Of the bottom layer, whose hitbox doesn't change with it. */
  animation: AnimationContent | null;
  walkable: boolean;
  /** Null when the tile is walkable or blocks as a whole. */
  hitbox: Uint8ClampedArray<ArrayBuffer> | null;
  interaction: Interaction | null;
  top: (TopContent & Drawn) | null;
  /** The hitbox as it is shown in edit mode. */
  hitboxCanvas: HTMLCanvasElement | null;
  /** Where the top layer stands, see `footLine`. */
  footLine: number | null;
}

/**
 * A player as the renderer animates it. Positions are in world pixels. Other
 * players move from `from` to their position between two messages; the local
 * player is always exactly at its position.
 */
export interface Walker {
  id: number;
  name: string;
  character: Character;
  x: number;
  y: number;
  dir: Dir;
  fromX: number;
  fromY: number;
  moveStart: number;
  moveDuration: number;
  /** How far they went since they last stood still, for the walking frames. */
  walked: number;
  movedAt: number;
  /** Where they were in the last frame. */
  lastX: number;
  lastY: number;
  /** How far they went on each axis without turning back, signed, for dust. */
  streakX: number;
  streakY: number;
}

/**
 * Our edits of a cell on their way. The tile shown is `sent` with what we
 * changed since, which goes out next.
 */
interface CellEdits {
  cell: Cell;
  /** The tile as the server has it, as far as we know. */
  server: TileState | null;
  /** Sent, and not answered yet, in order. */
  pending: Change[];
  /** What the server will have once it has applied them. */
  sent: TileState | null;
  timer?: number;
}

export type Status = "loggedOut" | "connecting" | "online" | "reconnecting";
export type Mode = "play" | "edit";
export type Cell = { x: number; y: number };
export type Menu = "account" | "world";
export interface OnlinePlayer {
  id: number;
  name: string;
  avatar: Pixels | null;
}
export type WorldMenu = Omit<Extract<ServerMessage, { t: "worldMenu" }>, "t">;
/** What the tile editor paints: a layer, or the hitbox of the bottom layer. */
export type EditLayer = Layer | "hitbox";

/** What a cell holds; null is an empty cell. */
export type TileContent =
  | (Pick<
      Tile,
      "pixels" | "animation" | "walkable" | "hitbox" | "interaction"
    > & {
      top: TopContent | null;
    })
  | null;

/**
 * What is open behind the plus button. `waiting` is set from asking the server
 * for something until it answers.
 */
export type ItemView =
  | { view: "library"; selected: number | null }
  /** Without an id, a new item is drawn. */
  | { view: "editor"; id: number | null; waiting: boolean }
  /** The next click on a cell places the item. */
  | { view: "placing"; id: number; waiting: boolean };

/** Something to tell the player: the text is the message `notice.<code>`. */
export type Notice =
  ErrorCode | "unreachable" | "googleFailed" | "googleOff" | "googleConnected";

export interface UiState {
  status: Status;
  authError: Notice | null;
  savedName: string | null;
  /** Set while someone new from Google chooses a name. */
  signup: { needsCode: boolean; error: Notice | null } | null;
  hasGoogle: boolean;
  hasPassword: boolean;
  /** When the player was created, in ms. */
  since: number | null;
  /** The own profile picture, null until it is drawn. */
  avatar: Pixels | null;
  /** What the own player looks like in the world. */
  character: Character;
  /** The account menu or the world menu, which take the place of the panels. */
  menu: Menu | null;
  /** Everyone else in this world. */
  players: OnlinePlayer[];
  /** What the world menu shows, as the server last sent it. */
  worldMenu: WorldMenu | null;
  world: WorldInfo | null;
  mode: Mode;
  selected: Cell | null;
  hovered: Cell | null;
  /** The one being painted, see layerFor. */
  layer: EditLayer;
  /** Whether a new top layer gets hideWhenUnder. Kept from cell to cell, so a
   * roof can be painted in one go. */
  newTopHides: boolean;
  /** The cell the player stands on. */
  position: Cell;
  library: LibraryItem[];
  /** The ones created last come first. */
  items: Item[];
  itemView: ItemView | null;
  /** What the player carries. */
  inventory: InventoryEntry[];
  inventoryOpen: boolean;
  /** Counts changes of tiles and placed items. */
  tilesVersion: number;
  /** Counts how often another player changed the selected cell. */
  selectedChanges: number;
  toast: { id: number; notice: Notice } | null;
}

const SESSION_KEY = "pixelworld.session";
const RECONNECT_DELAYS = [500, 1000, 2000, 4000, 8000];
/** While painting, a cell is sent to the server at most this often. */
const EDIT_INTERVAL_MS = 100;
/** The profile picture is sent at most this often while it is painted. */
const AVATAR_INTERVAL_MS = 500;
/** How long a double click waits for the editor of its cell, in ms. */
const PENDING_DOUBLE_CLICK_MS = 1000;
/** How long to wait for the server to say a trip is happening. */
const DEPART_TIMEOUT_MS = 5000;
/** Other players jump over distances longer than this, in world pixels. */
const MAX_GLIDE = 100;

export const tileKey = (x: number, y: number) => `${x},${y}`;

function readSession(): { token: string; name: string } | null {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null");
  } catch {
    return null;
  }
}

/**
 * Owns the WebSocket and the client's copy of the world. React reads `UiState`
 * through subscribe/getSnapshot; the canvas reads tiles and walkers directly.
 */
export class GameClient {
  /** The world the player is in, or wants to log in to. */
  worldName: string;
  /** Called when the player goes to another world, before it is shown. */
  onArrival: ((arrival: Arrival) => void) | null = null;
  /** Leaving for another world, before its welcome is there. */
  onDepart: ((arrival: Arrival) => void) | null = null;
  /** The trip didn't happen after all. */
  onStay: (() => void) | null = null;
  /**
   * Asked for another world and waiting for its welcome. `confirmed` once
   * the server said it is coming; until then a timer gives up.
   */
  private departing: {
    arrival: Arrival;
    confirmed: boolean;
    timer?: number;
  } | null = null;
  /**
   * The open tile editor applies a library tile, see doubleClickCell. It
   * says false if it is the editor of another cell.
   */
  private onLibraryTile: ((cell: Cell, item: LibraryItem) => boolean) | null =
    null;
  /** A double click faster than the editor of its cell could open. */
  private pendingLibraryTile: {
    cell: Cell;
    item: LibraryItem;
    at: number;
  } | null = null;
  /** Profile pictures of the other players, by id. */
  private readonly avatars = new Map<number, Pixels | null>();
  readonly tiles = new Map<string, Tile>();
  /** By cell, like the tiles. */
  readonly placedItems = new Map<string, PlacedItem>();
  /** The picture of every item, by its id. */
  readonly itemCanvases = new Map<number, HTMLCanvasElement>();
  readonly others = new Map<number, Walker>();
  /** Texts showing in the world right now. The server adds and removes them. */
  readonly texts = new Map<number, WorldText>();
  me: Walker | null = null;
  /** What the server knows about our position, or will soon. */
  private synced: Pick<PlayerState, "x" | "y" | "dir"> | null = null;
  tileSize = 32;
  /** The player chose the layer to paint; only for simple, see layerFor. */
  private layerChosen = false;
  /** Pixels at the right edge covered by the tile editor (CSS px). */
  rightInset = 0;

  private ws: WebSocket | null = null;
  /** Set after returning from Google, until we are in the world. */
  private connectGoogleOnWelcome = false;
  /** The profile picture changed, but the server doesn't have it yet. */
  private avatarUnsent = false;
  /** The profile picture as the server has it, which changes are sent against. */
  private avatarSent: Pixels | null = null;
  private characterUnsent = false;
  private avatarTimer: number | null = null;
  private reconnectAttempt = 0;
  private reconnectTimer: number | undefined;
  private toastTimer: number | undefined;
  /** Cells with edits of ours that the server hasn't answered yet. */
  private edits = new Map<string, CellEdits>();
  /** The ids of the library tiles the player has used, the last one last. */
  private usedTiles: number[] = [];
  private listeners = new Set<() => void>();
  private ui: UiState;

  constructor(worldName: string) {
    this.worldName = worldName;
    const session = readSession();
    this.ui = {
      status: "loggedOut",
      authError: null,
      savedName: session?.name ?? null,
      signup: null,
      hasGoogle: false,
      hasPassword: false,
      since: null,
      avatar: null,
      character: DEFAULT_CHARACTER,
      menu: null,
      world: null,
      mode: "play",
      selected: null,
      hovered: null,
      layer: "bottom",
      newTopHides: false,
      position: { x: 0, y: 0 },
      library: [],
      items: [],
      itemView: null,
      inventory: [],
      inventoryOpen: false,
      players: [],
      worldMenu: null,
      tilesVersion: 0,
      selectedChanges: 0,
      toast: null,
    };
  }

  // React store

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.ui;

  private setUi(patch: Partial<UiState>) {
    this.ui = { ...this.ui, ...patch };
    for (const listener of this.listeners) listener();
  }

  showToast(notice: Notice) {
    window.clearTimeout(this.toastTimer);
    this.setUi({ toast: { id: Date.now(), notice } });
    this.toastTimer = window.setTimeout(
      () => this.setUi({ toast: null }),
      4000,
    );
  }

  // Connection and login

  /** Logs in after returning from Google, or resumes a stored session. */
  start() {
    const outcome = location.hash.slice(1);
    if (outcome.startsWith("google")) {
      history.replaceState(null, "", location.pathname + location.search);
    }
    switch (outcome) {
      case "google":
        this.connect({ t: "google", world: this.worldName });
        return;
      case "google-connect":
        this.connectGoogleOnWelcome = true;
        break;
      case "google-failed":
        this.setUi({ authError: "googleFailed" });
        return;
      case "google-off":
        this.setUi({ authError: "googleOff" });
        return;
    }
    this.resume();
  }

  /** The page that sends the browser to Google. It returns to `start`. */
  googleUrl(connect = false): string {
    const params = new URLSearchParams({ world: this.worldName });
    if (connect) params.set("connect", "1");
    return `/auth/google?${params}`;
  }

  signup(name: string, code: string) {
    this.connect({ t: "signup", name, code, world: this.worldName });
  }

  cancelSignup() {
    this.setUi({ signup: null });
  }

  /** Resumes a stored session, if there is one. Returns whether it tried. */
  resume(): boolean {
    const session = readSession();
    if (!session) return false;
    this.connect({ t: "resume", token: session.token, world: this.worldName });
    return true;
  }

  login(name: string, password: string) {
    this.connect({ t: "login", name, password, world: this.worldName });
  }

  logout() {
    this.send({ t: "logout" });
    localStorage.removeItem(SESSION_KEY);
    this.disconnect();
    this.setUi({
      status: "loggedOut",
      authError: null,
      savedName: null,
      avatar: null,
      menu: null,
    });
  }

  // Main menu and profile picture

  toggleMenu(menu: Menu) {
    if (this.ui.menu === menu) return this.closeMenu();
    const { itemView } = this.ui;
    if (menu === "world") this.send({ t: "worldMenu" });
    // It takes the place of the other panels.
    this.setUi({
      menu,
      selected: null,
      inventoryOpen: false,
      // A drawing that isn't saved yet is still there afterwards.
      itemView: itemView?.view === "editor" ? itemView : null,
    });
  }

  closeMenu() {
    this.setUi({ menu: null });
  }

  // Worlds

  /** Where the player was last, or the origin. */
  enterWorld(name: string) {
    this.depart(sameFamily(this.worldName, name) ? "subworld" : "overworld");
    this.send({ t: "enterWorld", world: name });
  }

  /** The player goes there once it is made. */
  createWorld(name: string, tileSize: number) {
    this.depart("overworld");
    this.send({ t: "createWorld", name, tileSize });
  }

  /** `name` is the part after the dot. */
  createSubworld(name: string) {
    this.depart("subworld");
    this.send({ t: "createSubworld", name });
  }

  setWorldAccess(isPublic: boolean, publicRole: PublicRole) {
    this.send({ t: "setWorldAccess", isPublic, publicRole });
  }

  setMember(name: string, role: Role | null) {
    this.send({ t: "setMember", name, role });
  }

  /**
   * Sends what is still waiting, before going to another world. Edits that
   * are still waiting when the server moves us are dropped, because they
   * would land in the new world.
   */
  private flushEdits() {
    for (const [key, edit] of this.edits) {
      window.clearTimeout(edit.timer);
      this.sendEdit(key);
    }
  }

  private updatePlayers() {
    const players = [...this.others.values()]
      .map(({ id, name }) => ({
        id,
        name,
        avatar: this.avatars.get(id) ?? null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    this.setUi({ players });
  }

  /** Shows the change right away and sends it a moment later. */
  setAvatar(pixels: Pixels) {
    this.setUi({ avatar: pixels });
    this.avatarUnsent = true;
    this.avatarTimer ??= window.setTimeout(
      () => this.sendAvatar(),
      AVATAR_INTERVAL_MS,
    );
  }

  /** Changes how the own player looks, for everyone. */
  setCharacter(character: Character) {
    if (this.me) this.me.character = character;
    this.setUi({ character });
    this.characterUnsent = this.ws?.readyState !== WebSocket.OPEN;
    this.send({ t: "setCharacter", character });
  }

  private sendAvatar() {
    if (this.avatarTimer !== null) clearTimeout(this.avatarTimer);
    this.avatarTimer = null;
    const { avatar } = this.ui;
    if (!avatar || this.ws?.readyState !== WebSocket.OPEN) return;
    const sent = this.avatarSent;
    const runs = sent && pixelRuns(bytesOf(sent), bytesOf(avatar));
    if (runs && runs.length < avatar.length) {
      this.send({ t: "patchAvatar", runs: CODEC.encode(runs) });
    } else if (!sent || runs) {
      this.send({ t: "setAvatar", pixels: encodePixels(avatar) });
    }
    this.avatarSent = avatar;
    this.avatarUnsent = false;
  }

  private connect(hello: ClientMessage) {
    // Once in the world, every retry stays "reconnecting" so the game stays on
    // screen and a failed attempt schedules the next one.
    const inWorld =
      this.ui.status === "online" || this.ui.status === "reconnecting";
    this.disconnect();
    this.setUi({
      status: inWorld ? "reconnecting" : "connecting",
      authError: null,
      signup: this.ui.signup && { ...this.ui.signup, error: null },
    });
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${protocol}://${location.host}/ws`);
    this.ws = ws;

    ws.onopen = () => sendText(ws, JSON.stringify(hello));
    ws.onmessage = (event) => {
      if (import.meta.env.DEV) debugStats.received(event.data);
      this.handle(JSON.parse(event.data) as ServerMessage);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      // Only reconnect when we were in the world; failed logins stay on the login screen.
      if (this.ui.status === "online" || this.ui.status === "reconnecting") {
        this.scheduleReconnect();
      } else if (this.ui.status === "connecting") {
        const error = "unreachable";
        const { signup, authError } = this.ui;
        this.setUi({
          status: "loggedOut",
          authError: authError ?? error,
          signup: signup && { ...signup, error },
        });
      }
    };
  }

  /** Also in the address, so reloading the page stays in this world. */
  private setWorldName(name: string) {
    this.worldName = name;
    const url = new URL(location.href);
    if (url.searchParams.get("world") === name) return;
    url.searchParams.set("world", name);
    history.replaceState(null, "", url);
  }

  private scheduleReconnect() {
    this.setUi({ status: "reconnecting" });
    const delay =
      RECONNECT_DELAYS[
        Math.min(this.reconnectAttempt, RECONNECT_DELAYS.length - 1)
      ];
    this.reconnectAttempt++;
    this.reconnectTimer = window.setTimeout(() => {
      const session = readSession();
      if (!session) {
        this.setUi({ status: "loggedOut" });
        return;
      }
      this.connect({
        t: "resume",
        token: session.token,
        world: this.worldName,
      });
    }, delay);
  }

  private disconnect() {
    window.clearTimeout(this.reconnectTimer);
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close();
  }

  private send(message: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      sendText(this.ws, JSON.stringify(message));
    }
  }

  // Incoming messages

  private handle(message: ServerMessage) {
    switch (message.t) {
      case "welcome":
        return this.onWelcome(message);
      case "authError":
        this.disconnect();
        localStorage.removeItem(SESSION_KEY);
        this.setUi({
          status: "loggedOut",
          authError: message.error,
          savedName: null,
          signup: null,
        });
        return;
      case "chooseName":
        this.disconnect();
        this.setUi({
          status: "loggedOut",
          signup: { needsCode: message.needsCode, error: null },
        });
        return;
      case "signupError":
        this.disconnect();
        this.setUi({
          status: "loggedOut",
          signup: this.ui.signup && {
            ...this.ui.signup,
            error: message.error,
          },
        });
        return;
      case "googleConnected":
        this.setUi({ hasGoogle: true });
        this.showToast("googleConnected");
        return;
      case "kicked":
        // Don't reconnect, or two windows would keep replacing each other.
        this.disconnect();
        this.setUi({ status: "loggedOut", authError: message.error });
        return;
      case "tile": {
        const { x, y } = message.tile;
        const whole = stateOf(decodeTile(message.tile) ?? undefined);
        return this.onTileChanged({ x, y }, { whole }, message.by);
      }
      case "tilePatched": {
        const { x, y, patch, by } = message;
        return this.onTileChanged({ x, y }, { patch }, by);
      }
      case "tileCleared":
        return this.onTileChanged(
          { x: message.x, y: message.y },
          { whole: null },
          message.by,
        );
      case "editRefused": {
        const tile = message.tile && decodeTile(message.tile);
        return this.onEditRefused(
          { x: message.x, y: message.y },
          stateOf(tile ?? undefined),
          message.error,
        );
      }
      case "travelling":
        if (!this.departing) this.depart(message.arrival, true);
        else {
          this.departing.confirmed = true;
          window.clearTimeout(this.departing.timer);
        }
        return;
      case "playerJoined": {
        const { player } = message;
        this.others.set(player.id, walkerFrom(player));
        this.avatars.set(player.id, decodeAvatar(player.avatar));
        return this.updatePlayers();
      }
      case "playerLeft":
        this.others.delete(message.id);
        this.avatars.delete(message.id);
        return this.updatePlayers();
      case "playerAvatar":
        this.avatars.set(message.id, decodePixels(message.avatar));
        return this.updatePlayers();
      case "playerAvatarPatched": {
        const avatar = this.avatars.get(message.id);
        const next =
          avatar && applyRuns(bytesOf(avatar), CODEC.decode(message.runs));
        if (next) this.avatars.set(message.id, pixelsOf(next));
        return this.updatePlayers();
      }
      case "playerCharacter": {
        const walker = this.others.get(message.id);
        if (walker) walker.character = message.character;
        return;
      }
      case "worldInfo": {
        // Without the right to build, edit mode closes.
        if (!canBuild(message.world.access)) this.setMode("play");
        this.setUi({ world: message.world });
        if (this.ui.menu === "world") this.send({ t: "worldMenu" });
        return;
      }
      case "worldMenu": {
        const { worlds, subworlds, members } = message;
        this.setUi({ worldMenu: { worlds, subworlds, members } });
        return;
      }
      case "playerMoved":
        return this.onPlayerMoved(message);
      case "position":
        if (this.me) {
          const { x, y, dir } = message;
          Object.assign(this.me, { x, y, fromX: x, fromY: y, dir });
          this.synced = { x, y, dir };
          this.updateCell();
        }
        return;
      case "textShown":
        this.texts.set(message.text.id, message.text);
        return;
      case "textHidden":
        this.texts.delete(message.id);
        return;
      case "librarySaved": {
        const { item, by } = message;
        const { library } = this.ui;
        if (by === this.me?.id) this.rememberUse(item.id);
        if (library.some(({ id }) => id === item.id)) {
          this.setUi({
            library: library.map((old) => (old.id === item.id ? item : old)),
          });
        } else {
          this.setUi({ library: [item, ...library] });
        }
        return;
      }
      case "libraryOrder": {
        const places = new Map(message.ids.map((id, i) => [id, i]));
        const place = ({ id }: LibraryItem) => places.get(id) ?? places.size;
        this.setUi({
          library: this.ui.library.toSorted((a, b) => place(a) - place(b)),
        });
        return;
      }
      case "libraryDeleted":
        this.setUi({
          library: this.ui.library.filter((item) => item.id !== message.id),
        });
        return;
      case "itemSaved":
        return this.onItemSaved(message.item, message.by);
      case "itemPlaced":
        return this.onItemPlaced(message.placed, message.by);
      case "inventory":
        this.setUi({ inventory: message.items });
        return;
      case "itemRemoved":
        this.placedItems.delete(tileKey(message.x, message.y));
        this.setUi({ tilesVersion: this.ui.tilesVersion + 1 });
        return;
      case "error":
        this.stopWaiting();
        this.showToast(message.error);
        // Instead of the world asked for.
        if (this.departing && !this.departing.confirmed) this.stay();
        // The server didn't have the picture we changed: send all of it.
        if (message.error === "invalidAvatar" && this.avatarSent) {
          this.avatarSent = null;
          this.avatarUnsent = true;
          this.sendAvatar();
        }
        return;
    }
  }

  private onWelcome(message: Extract<ServerMessage, { t: "welcome" }>) {
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ token: message.token, name: message.you.name }),
    );
    // Edits the server may have missed while the connection was down, if we
    // are back in the world they were made in: all we changed since what we
    // last knew of the server, to apply to what it has now.
    const missed =
      this.ui.status === "reconnecting" &&
      message.world.name === this.ui.world?.name
        ? [...this.edits.values()].map(({ cell, server }) => {
            const local = this.getTile(cell.x, cell.y);
            return {
              cell,
              local,
              change: changeBetween(server, stateOf(local)),
            };
          })
        : [];
    for (const edit of this.edits.values()) window.clearTimeout(edit.timer);
    this.edits.clear();

    this.reconnectAttempt = 0;
    // Before anything of the new world is there, so the old one can go away.
    // After a trip we asked for, also if the connection dropped on the way.
    const arrival = message.arrival ?? this.departing?.arrival ?? null;
    window.clearTimeout(this.departing?.timer);
    this.departing = null;
    if (arrival) this.onArrival?.(arrival);
    this.setWorldName(message.world.name);
    this.tileSize = message.world.tileSize;
    this.tiles.clear();
    for (const tile of message.tiles) this.putTile(tile, decodeTile(tile));
    this.itemCanvases.clear();
    for (const item of message.items) this.drawItem(item);
    this.placedItems.clear();
    for (const placed of message.placedItems) {
      this.placedItems.set(tileKey(placed.x, placed.y), placed);
    }
    this.stopWaiting(); // an answer may have been lost with the connection
    this.texts.clear();
    for (const text of message.texts) this.texts.set(text.id, text);
    this.others.clear();
    this.avatars.clear();
    for (const player of message.players) {
      this.others.set(player.id, walkerFrom(player));
      this.avatars.set(player.id, decodeAvatar(player.avatar));
    }
    this.me = walkerFrom(message.you);
    this.avatarSent = message.avatar ? decodePixels(message.avatar) : null;
    // A change that didn't get through yet wins.
    if (this.characterUnsent) this.me.character = this.ui.character;
    const { x, y, dir } = message.you;
    this.synced = { x, y, dir };
    this.usedTiles = message.usedTiles;
    this.setUi({
      status: "online",
      authError: null,
      savedName: message.you.name,
      signup: null,
      hasGoogle: message.hasGoogle,
      hasPassword: message.hasPassword,
      since: message.since,
      // A change that didn't get through yet wins.
      avatar: this.avatarUnsent
        ? this.ui.avatar
        : message.avatar
          ? decodePixels(message.avatar)
          : null,
      character: this.me.character,
      world: message.world,
      library: message.library,
      items: message.items,
      inventory: message.inventory,
      position: cellAt(message.you, this.tileSize),
      tilesVersion: this.ui.tilesVersion + 1,
    });
    this.updatePlayers();
    if (!canBuild(message.world.access)) this.setMode("play");
    if (message.arrival) {
      // What was open belongs to the world that was left.
      this.setUi({ selected: null, hovered: null, itemView: null });
      if (this.ui.menu === "world") this.send({ t: "worldMenu" });
    }
    for (const { cell, local, change } of missed) {
      if (!change) continue;
      const now = stateOf(this.getTile(cell.x, cell.y));
      const merged = applyChange(now, change, this.frameBytes());
      // If ours doesn't fit what is there now, ours as it was.
      this.editTile(
        cell,
        merged === undefined ? (local ?? null) : contentOf(merged),
      );
    }
    if (this.avatarUnsent) this.sendAvatar();
    if (this.characterUnsent) this.setCharacter(this.ui.character);
    if (this.connectGoogleOnWelcome) {
      this.connectGoogleOnWelcome = false;
      this.send({ t: "connectGoogle" });
    }
  }

  /**
   * A change the server applied, ours or someone else's. Ours that it
   * hasn't applied yet come after it there, so they go on top of it here.
   */
  private onTileChanged(cell: Cell, change: Change, by: number) {
    const key = tileKey(cell.x, cell.y);
    const edit = this.edits.get(key);
    const mine = by === this.me?.id;
    if (!edit) {
      // An answer to something from before a reconnect has nothing to do.
      if (mine) return;
      const before = stateOf(this.getTile(cell.x, cell.y));
      const after = applyChange(before, change, this.frameBytes());
      if (after !== undefined) this.showTile(cell, contentOf(after));
      return;
    }
    const server = applyChange(edit.server, change, this.frameBytes());
    if (mine) edit.pending.shift();
    this.rebase(key, server === undefined ? edit.server : server, !mine, true);
  }

  /**
   * One of our edits wasn't applied: the cell shows what the server has, with
   * ours still on the way, and we stop sending what we had.
   */
  private onEditRefused(
    cell: Cell,
    server: TileState | null,
    error: ErrorCode,
  ) {
    const key = tileKey(cell.x, cell.y);
    const edit = this.edits.get(key);
    if (!edit) {
      this.showToast(error);
      return this.showTile(cell, contentOf(server));
    }
    const refused = edit.pending.shift();
    // Someone else's edit came first, so ours no longer fit what the server
    // had (it removed the tile, or the frames we changed). That isn't a
    // mistake: ours goes out again against what the server has, whole if
    // the tile is gone, as it did when tiles always went whole.
    const conflict =
      error === "invalidTile" &&
      refused !== undefined &&
      applyChange(server, refused, this.frameBytes()) === undefined;
    if (conflict) {
      this.rebase(key, server, true, true);
      const still = this.edits.get(key);
      if (still && still.timer === undefined) this.sendEdit(key);
      return;
    }
    this.showToast(error);
    window.clearTimeout(edit.timer);
    edit.timer = undefined;
    this.rebase(key, server, true, false);
  }

  /**
   * Shows what the server has with our changes on top: the ones it hasn't
   * answered yet, and with `keepUnsent` the ones not sent yet.
   */
  private rebase(
    key: string,
    server: TileState | null,
    foreign: boolean,
    keepUnsent: boolean,
  ) {
    const edit = this.edits.get(key)!;
    const { cell } = edit;
    const shown = stateOf(this.getTile(cell.x, cell.y));
    const unsent = keepUnsent ? changeBetween(edit.sent, shown) : null;
    const frameBytes = this.frameBytes();
    edit.server = server;
    // One that doesn't fit any more will be refused, so it is left out.
    let fits = true;
    edit.sent = edit.pending.reduce((state, change) => {
      const after = applyChange(state, change, frameBytes);
      if (after === undefined) fits = false;
      return after ?? state;
    }, server);
    // Then ours stays as it is, to go out again once it is refused.
    const next =
      keepUnsent && !fits
        ? shown
        : unsent
          ? (applyChange(edit.sent, unsent, frameBytes) ?? shown)
          : edit.sent;
    if (foreign) this.showTile(cell, contentOf(next));
    else if (changeBetween(shown, next)) {
      this.putTile(cell, contentOf(next));
      this.setUi({ tilesVersion: this.ui.tilesVersion + 1 });
    }
    this.forgetEditIfDone(key);
  }

  /** How many bytes one frame of a layer has in this world. */
  private frameBytes() {
    return this.tileSize * this.tileSize * 4;
  }

  /** A change from the server, which the tile editor follows. */
  private showTile(cell: Cell, content: TileContent) {
    this.putTile(cell, content);
    const { selected, selectedChanges, tilesVersion } = this.ui;
    const isSelected = selected?.x === cell.x && selected.y === cell.y;
    this.setUi({
      tilesVersion: tilesVersion + 1,
      selectedChanges: selectedChanges + (isSelected ? 1 : 0),
    });
  }

  private onItemSaved(item: Item, by: number) {
    this.drawItem(item);
    const { items, itemView } = this.ui;
    const known = items.some(({ id }) => id === item.id);
    this.setUi({
      items: known
        ? items.map((old) => (old.id === item.id ? item : old))
        : [item, ...items],
    });
    if (by === this.me?.id && itemView?.view === "editor") {
      this.setUi({ itemView: { view: "library", selected: item.id } });
    }
  }

  private onItemPlaced(placed: PlacedItem, by: number) {
    this.placedItems.set(tileKey(placed.x, placed.y), placed);
    this.setUi({ tilesVersion: this.ui.tilesVersion + 1 });
    if (by === this.me?.id && this.ui.itemView?.view === "placing") {
      this.openItems(placed.itemId);
    }
  }

  private drawItem({ id, pixels }: Item) {
    const canvas = this.itemCanvases.get(id);
    this.itemCanvases.set(
      id,
      pixelsToCanvas(decodePixels(pixels), this.tileSize, canvas),
    );
  }

  private onPlayerMoved(message: Extract<ServerMessage, { t: "playerMoved" }>) {
    const walker = this.others.get(message.id);
    if (!walker) return;
    const now = performance.now();
    const distance = Math.hypot(message.x - walker.x, message.y - walker.y);
    if (distance > MAX_GLIDE) {
      walker.fromX = message.x;
      walker.fromY = message.y;
    } else if (distance > 0) {
      // Go there from wherever the sprite is drawn right now, for about as long
      // as it takes until the next message.
      [walker.fromX, walker.fromY] = walkerPosition(walker, now);
      const gap = now - walker.moveStart;
      walker.moveDuration = gap < 150 ? Math.max(50, gap) : 60;
      walker.moveStart = now;
    }
    walker.x = message.x;
    walker.y = message.y;
    walker.dir = message.dir;
  }

  private putTile({ x, y }: Cell, content: TileContent) {
    const key = tileKey(x, y);
    if (!content) {
      this.tiles.delete(key);
      return;
    }
    const { pixels, animation, walkable, hitbox, interaction, top } = content;
    const existing = this.tiles.get(key);
    this.tiles.set(key, {
      x,
      y,
      pixels,
      animation,
      ...this.drawFrames(pixels, animation, existing),
      walkable,
      hitbox,
      interaction,
      hitboxCanvas:
        hitbox &&
        pixelsToCanvas(
          hitboxToPixels({ walkable, hitbox }, this.tileSize),
          this.tileSize,
        ),
      footLine: footLine({ walkable, hitbox }, this.tileSize),
      top: top && {
        ...top,
        ...this.drawFrames(top.pixels, top.animation, existing?.top),
      },
    });
  }

  /** Into the canvases a layer had before, where there are enough. */
  private drawFrames(
    pixels: Pixels,
    animation: AnimationContent | null,
    before: Drawn | null | undefined,
  ): Drawn {
    const canvases = framesOf(pixels, animation).map((frame, i) =>
      pixelsToCanvas(frame, this.tileSize, before?.canvases[i]),
    );
    return { canvas: canvases[0], canvases };
  }

  // World queries

  getTile(x: number, y: number): Tile | undefined {
    return this.tiles.get(tileKey(x, y));
  }

  getItemAt(x: number, y: number): Item | undefined {
    const placed = this.placedItems.get(tileKey(x, y));
    return placed && this.ui.items.find(({ id }) => id === placed.itemId);
  }

  /** What blocks players in a cell. */
  solidAt(x: number, y: number): boolean | Hitbox {
    return solidPart(this.getTile(x, y));
  }

  // Player actions

  /** Tells the server where the player is and looks, if that changed. */
  syncPlayer() {
    if (!this.me) return;
    const { x, y, dir } = this.me;
    if (x !== this.synced?.x || y !== this.synced.y) {
      this.send({ t: "move", x, y, dir });
    } else if (dir !== this.synced.dir) {
      this.send({ t: "face", dir });
    }
    this.synced = { x, y, dir };
  }

  /** Call after moving the player. */
  updateCell() {
    if (!this.me) return;
    const cell = cellAt(this.me, this.tileSize);
    const { x, y } = this.ui.position;
    if (cell.x !== x || cell.y !== y) this.setUi({ position: cell });
  }

  /** What the player could interact with from where they stand and look. */
  getInteractionTarget(): InteractionTarget | null {
    return (
      this.me &&
      interactionTarget(this.me, this.tileSize, (x, y) => {
        const tile = this.getTile(x, y);
        return {
          walkable: tile?.walkable ?? false,
          interaction: tile?.interaction ?? null,
          hasItem: this.placedItems.has(tileKey(x, y)),
        };
      })
    );
  }

  /** Returns whether there was something to interact with. */
  interact(): boolean {
    if (this.departing) return false;
    const target = this.getInteractionTarget();
    if (!target) return false;
    this.flushEdits(); // a portal may lead to another world
    const portal =
      target.use === "tile" && target.interaction.kind === "portal"
        ? target.interaction.world
        : undefined;
    const here = this.worldName;
    if (portal === null && isSubworld(here)) this.depart("subworld");
    else if (portal && isPortalTarget(here, portal)) {
      this.depart(sameFamily(here, portal) ? "subworld" : "overworld");
    }
    this.syncPlayer(); // the server finds the target from where we are now
    this.send({ t: "interact" });
    return true;
  }

  /**
   * The old world goes away right away; the new one comes with its welcome,
   * however long that takes.
   */
  private depart(arrival: Arrival, confirmed = false) {
    if (this.departing) return;
    this.flushEdits();
    this.departing = { arrival, confirmed };
    // A request the server didn't act on would otherwise leave it black.
    if (!confirmed) {
      this.departing.timer = window.setTimeout(
        () => this.stay(),
        DEPART_TIMEOUT_MS,
      );
    }
    this.onDepart?.(arrival);
  }

  private stay() {
    if (!this.departing) return;
    window.clearTimeout(this.departing.timer);
    this.departing = null;
    this.onStay?.();
  }

  toggleInventory() {
    this.setUi({ inventoryOpen: !this.ui.inventoryOpen, menu: null });
  }

  closeInventory() {
    this.setUi({ inventoryOpen: false });
  }

  /** Puts one of these items where the player stands. */
  dropItem(itemId: number) {
    this.syncPlayer(); // the server finds the cell from where we are now
    this.send({ t: "dropItem", itemId });
  }

  /** Closes the texts we triggered, for everyone. */
  dismissTexts() {
    const mine = [...this.texts.values()].some((t) => t.by === this.me?.id);
    if (mine) this.send({ t: "dismissTexts" });
  }

  // Edit mode

  setMode(mode: Mode) {
    const { itemView, world } = this.ui;
    if (mode === this.ui.mode) return;
    if (mode === "edit" && !canBuild(world?.access ?? null)) return;
    this.setUi({
      mode,
      selected: null,
      hovered: null,
      inventoryOpen: false,
      // A drawing that isn't saved yet is still there when coming back.
      itemView: itemView?.view === "editor" ? itemView : null,
    });
  }

  toggleMode() {
    this.setMode(this.ui.mode === "play" ? "edit" : "play");
  }

  setHovered(cell: Cell | null) {
    const current = this.ui.hovered;
    if (current?.x === cell?.x && current?.y === cell?.y) return;
    this.setUi({ hovered: cell });
  }

  clickCell(cell: Cell) {
    const { itemView } = this.ui;
    if (itemView?.view === "placing") this.placeItem(itemView.id, cell);
    // The item editor is only left on purpose, or the drawing would be lost.
    else if (itemView?.view !== "editor") this.select(cell);
  }

  /**
   * On an empty cell, puts the tile used last from the library there,
   * through the tile editor the first click opened, so it can be undone.
   */
  doubleClickCell(cell: Cell) {
    const { mode, world, selected, itemView } = this.ui;
    if (mode !== "edit" || !canBuild(world?.access ?? null) || itemView) return;
    const here = selected?.x === cell.x && selected.y === cell.y;
    if (!here || this.getTile(cell.x, cell.y)) return;
    const item = this.lastUsedTile();
    if (item && !this.onLibraryTile?.(cell, item)) {
      this.pendingLibraryTile = { cell, item, at: performance.now() };
    }
  }

  /** The tile editor applies library tiles for a double click with this. */
  setLibraryTileHandler(
    handler: ((cell: Cell, item: LibraryItem) => boolean) | null,
  ) {
    this.onLibraryTile = handler;
    const pending = this.pendingLibraryTile;
    if (!handler || !pending) return;
    // Only for a moment: a later double click on another cell won't wait.
    const recent = performance.now() - pending.at < PENDING_DOUBLE_CLICK_MS;
    if (!recent || handler(pending.cell, pending.item)) {
      this.pendingLibraryTile = null;
    }
  }

  /** The first one of the library if the player hasn't used any yet. */
  private lastUsedTile(): LibraryItem | undefined {
    // Only a top layer doesn't make a tile.
    const tiles = this.ui.library.filter(({ layer }) => layer !== "top");
    for (const id of this.usedTiles.toReversed()) {
      const item = tiles.find((candidate) => candidate.id === id);
      if (item) return item;
    }
    return tiles[0];
  }

  private select(cell: Cell) {
    const current = this.ui.selected;
    if (current?.x === cell.x && current?.y === cell.y) return;
    // For the portal targets the editor suggests.
    if (!this.ui.worldMenu) this.send({ t: "worldMenu" });
    this.setUi({
      selected: cell,
      layer: this.layerFor(cell),
      itemView: null,
      menu: null,
    });
  }

  /**
   * The layer to paint in a cell that is being selected. The editor opens on the
   * top layer where there is one, else on the bottom layer. In the advanced
   * editor the layer then stays from cell to cell until it closes. The simple
   * one goes by each cell, unless the player chose a layer, which stays until a
   * cell without a top layer.
   */
  private layerFor(cell: Cell): EditLayer {
    const { selected, layer } = this.ui;
    const top = this.getTile(cell.x, cell.y)?.top;
    const simple = readEditorMode() === "simple";
    if (!selected || (!top && (simple || layer === "bottom"))) {
      this.layerChosen = false;
    }
    if (selected && (!simple || this.layerChosen)) return layer;
    return top ? "top" : "bottom";
  }

  /** `chosen` is false when it only follows what is being painted. */
  setLayer(layer: EditLayer, chosen = true) {
    this.layerChosen = chosen;
    this.setUi({ layer });
  }

  setNewTopHides(newTopHides: boolean) {
    this.setUi({ newTopHides });
  }

  closeEditor() {
    this.setUi({ selected: null });
  }

  /** The tile editor reports its width so the camera can keep the cell in view. */
  setRightInset(px: number) {
    this.rightInset = px;
  }

  /**
   * Changes a cell right away and tells the server, at most every
   * EDIT_INTERVAL_MS per cell so that painting doesn't flood it.
   */
  editTile(cell: Cell, content: TileContent) {
    const key = tileKey(cell.x, cell.y);
    if (!this.edits.has(key)) {
      // Nothing of ours is on the way, so the tile was the server's.
      const server = stateOf(this.getTile(cell.x, cell.y));
      this.edits.set(key, { cell, server, sent: server, pending: [] });
    }
    this.putTile(cell, content);
    this.setUi({ tilesVersion: this.ui.tilesVersion + 1 });
    if (this.edits.get(key)!.timer === undefined) this.sendEdit(key);
  }

  private sendEdit(key: string) {
    const edit = this.edits.get(key);
    if (!edit) return;
    edit.timer = undefined;
    const { x, y } = edit.cell;
    const tile = this.getTile(x, y);
    const local = stateOf(tile);
    // Only what changed since the last one, unless there is no tile to change.
    const change = changeBetween(edit.sent, local);
    if (!change) return this.forgetEditIfDone(key);
    if ("patch" in change) {
      this.send({ t: "patchTile", x, y, patch: change.patch });
    } else if (tile) {
      this.send({
        t: "setTile",
        x,
        y,
        pixels: encodePixels(tile.pixels),
        animation: encodeAnimation(tile.animation),
        walkable: tile.walkable,
        hitbox: tile.hitbox && encodePixels(tile.hitbox),
        interaction: tile.interaction,
        top: encodeTop(tile.top),
      });
    } else {
      this.send({ t: "clearTile", x, y });
    }
    edit.pending.push(change);
    edit.sent = local;
    edit.timer = window.setTimeout(() => this.sendEdit(key), EDIT_INTERVAL_MS);
  }

  private forgetEditIfDone(key: string) {
    const edit = this.edits.get(key);
    if (!edit || edit.pending.length > 0 || edit.timer !== undefined) return;
    const { x, y } = edit.cell;
    if (!changeBetween(edit.sent, stateOf(this.getTile(x, y)))) {
      this.edits.delete(key);
    }
  }

  /**
   * Saves a cell or one layer of it, over the library tile `replaces` if given.
   */
  saveToLibrary(
    name: string,
    layer: LibraryKind,
    content: NonNullable<TileContent>,
    replaces: number | null,
  ) {
    const { pixels, animation, walkable, hitbox } = content;
    const top = encodeTop(content.top);
    const save = { t: "librarySave", name, replaces } as const;
    if (layer === "top") {
      if (top) this.send({ ...save, layer, ...top });
      return;
    }
    const ground = {
      pixels: encodePixels(pixels),
      animation: encodeAnimation(animation),
      walkable,
      hitbox: hitbox && encodePixels(hitbox),
    };
    if (layer === "bottom") this.send({ ...save, layer, ...ground });
    else this.send({ ...save, layer, ...ground, top });
  }

  /** Tells the server that the player painted with a library tile. */
  useLibraryTile(id: number) {
    this.rememberUse(id);
    this.send({ t: "libraryUse", id });
  }

  private rememberUse(id: number) {
    this.usedTiles = [...this.usedTiles.filter((used) => used !== id), id];
  }

  /**
   * Moves a library tile to where another one is, which makes room towards
   * where the tile came from. Shows right away; the server answers with the
   * order.
   */
  moveInLibrary(id: number, to: number) {
    const { library } = this.ui;
    const item = library.find((candidate) => candidate.id === id);
    const index = library.findIndex((candidate) => candidate.id === to);
    if (!item || index < 0 || id === to) return;
    const moved = library.filter((candidate) => candidate !== item);
    moved.splice(index, 0, item);
    this.setUi({ library: moved });
    const before = moved[index + 1]?.id ?? null;
    this.send({ t: "libraryMove", id, before });
  }

  deleteFromLibrary(id: number) {
    this.send({ t: "libraryDelete", id });
  }

  // Items

  openItems(selected: number | null = null) {
    this.setUi({
      itemView: { view: "library", selected },
      selected: null,
      menu: null,
    });
  }

  closeItems() {
    this.setUi({ itemView: null });
  }

  /** Without an id, to draw a new one. */
  editItem(id: number | null) {
    this.setUi({ itemView: { view: "editor", id, waiting: false } });
  }

  startPlacing(id: number) {
    this.setUi({ itemView: { view: "placing", id, waiting: false } });
  }

  /** The item editor closes once the server has saved the item. */
  saveItem(id: number | null, name: string, kind: ItemKind, pixels: Pixels) {
    this.setUi({ itemView: { view: "editor", id, waiting: true } });
    const encoded = encodePixels(pixels);
    this.send({ t: "itemSave", id, name, kind, pixels: encoded });
  }

  /** The library opens again once the server has placed the item. */
  private placeItem(itemId: number, { x, y }: Cell) {
    const { itemView } = this.ui;
    // A double click must not place two.
    if (itemView?.view !== "placing" || itemView.waiting) return;
    this.setUi({ itemView: { ...itemView, waiting: true } });
    this.send({ t: "placeItem", x, y, itemId });
  }

  removeItem({ x, y }: Cell) {
    this.send({ t: "removeItem", x, y });
  }

  private stopWaiting() {
    const { itemView } = this.ui;
    if (itemView && itemView.view !== "library") {
      this.setUi({ itemView: { ...itemView, waiting: false } });
    }
  }
}

export function decodeTop(top: TopLayer): TopContent {
  return {
    pixels: decodePixels(top.pixels),
    hideWhenUnder: top.hideWhenUnder,
    animation: decodeAnimation(top.animation),
  };
}

export function encodeTop(top: TopContent | null): TopLayer | null {
  return (
    top && {
      pixels: encodePixels(top.pixels),
      hideWhenUnder: top.hideWhenUnder,
      animation: encodeAnimation(top.animation),
    }
  );
}

function decodeTile(tile: TileData): TileContent {
  const { pixels, animation, walkable, hitbox, interaction, top } = tile;
  return {
    pixels: decodePixels(pixels),
    animation: decodeAnimation(animation),
    walkable,
    hitbox: hitbox === null ? null : decodePixels(hitbox),
    interaction,
    top: top && decodeTop(top),
  };
}

/** Counted for the debug info in development. */
function sendText(ws: WebSocket, text: string) {
  if (import.meta.env.DEV) debugStats.sent(text);
  ws.send(text);
}

const decodeAvatar = (avatar: string | null) =>
  avatar ? decodePixels(avatar) : null;

function walkerFrom(player: PlayerState): Walker {
  return {
    id: player.id,
    name: player.name,
    character: player.character,
    x: player.x,
    y: player.y,
    dir: player.dir,
    fromX: player.x,
    fromY: player.y,
    moveStart: 0,
    moveDuration: 0,
    walked: 0,
    movedAt: 0,
    lastX: player.x,
    lastY: player.y,
    streakX: 0,
    streakY: 0,
  };
}

/** Where a walker is at `now`, in world pixels that aren't rounded yet. */
export function walkerPosition(walker: Walker, now: number): [number, number] {
  const { fromX, fromY, moveDuration, moveStart, x, y } = walker;
  if (now >= moveStart + moveDuration) return [x, y];
  const t = Math.max(0, (now - moveStart) / moveDuration);
  return [fromX + (x - fromX) * t, fromY + (y - fromY) * t];
}
