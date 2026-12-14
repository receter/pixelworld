import {
  type ClientMessage,
  type Dir,
  type LibraryItem,
  type PlayerState,
  type ServerMessage,
  type WorldInfo,
} from "../../shared/protocol.ts";
import { decodePixels, encodePixels, pixelsToCanvas } from "./pixels.ts";
import { playerHue } from "./sprites.ts";

export interface Tile {
  x: number;
  y: number;
  pixels: Uint8ClampedArray<ArrayBuffer>;
  walkable: boolean;
  canvas: HTMLCanvasElement;
}

/** A player as the renderer animates it: a tile position plus the step in progress. */
export interface Walker {
  id: number;
  name: string;
  hue: number;
  x: number;
  y: number;
  dir: Dir;
  fromX: number;
  fromY: number;
  moveStart: number;
  moveDuration: number;
  steps: number;
}

export type Status = "loggedOut" | "connecting" | "online" | "reconnecting";
export type Mode = "play" | "edit";
export type Cell = { x: number; y: number };

/** What waits for a decision when the open tile editor has unsaved changes. */
export type PendingAction =
  { kind: "select"; cell: Cell } | { kind: "close" } | { kind: "play" };

export interface UiState {
  status: Status;
  authError: string | null;
  savedName: string | null;
  world: WorldInfo | null;
  mode: Mode;
  selected: Cell | null;
  hovered: Cell | null;
  position: Cell;
  library: LibraryItem[];
  playerCount: number;
  tilesVersion: number;
  pending: PendingAction | null;
  toast: { id: number; text: string } | null;
}

const SESSION_KEY = "pixelworld.session";
const RECONNECT_DELAYS = [500, 1000, 2000, 4000, 8000];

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
  readonly worldName: string;
  readonly tiles = new Map<string, Tile>();
  readonly others = new Map<number, Walker>();
  me: Walker | null = null;
  tileSize = 32;
  /** Pixels at the right edge covered by the tile editor (CSS px). */
  rightInset = 0;

  private ws: WebSocket | null = null;
  private reconnectAttempt = 0;
  private reconnectTimer: number | undefined;
  private toastTimer: number | undefined;
  private editorDirty = false;
  private listeners = new Set<() => void>();
  private ui: UiState;

  constructor(worldName: string) {
    this.worldName = worldName;
    const session = readSession();
    this.ui = {
      status: "loggedOut",
      authError: null,
      savedName: session?.name ?? null,
      world: null,
      mode: "play",
      selected: null,
      hovered: null,
      position: { x: 0, y: 0 },
      library: [],
      playerCount: 0,
      tilesVersion: 0,
      pending: null,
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

  showToast(text: string) {
    window.clearTimeout(this.toastTimer);
    this.setUi({ toast: { id: Date.now(), text } });
    this.toastTimer = window.setTimeout(
      () => this.setUi({ toast: null }),
      4000,
    );
  }

  // Connection and login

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
    this.setUi({ status: "loggedOut", authError: null, savedName: null });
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
    });
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${protocol}://${location.host}/ws`);
    this.ws = ws;

    ws.onopen = () => ws.send(JSON.stringify(hello));
    ws.onmessage = (event) =>
      this.handle(JSON.parse(event.data) as ServerMessage);
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      // Only reconnect when we were in the world; failed logins stay on the login screen.
      if (this.ui.status === "online" || this.ui.status === "reconnecting") {
        this.scheduleReconnect();
      } else if (this.ui.status === "connecting") {
        this.setUi({
          status: "loggedOut",
          authError:
            this.ui.authError ?? "Can't reach the server. Is it running?",
        });
      }
    };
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
      this.ws.send(JSON.stringify(message));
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
          authError: message.message,
          savedName: null,
        });
        return;
      case "kicked":
        // Don't reconnect, or two windows would keep replacing each other.
        this.disconnect();
        this.setUi({ status: "loggedOut", authError: message.message });
        return;
      case "tile":
        this.putTile(
          message.tile.x,
          message.tile.y,
          decodePixels(message.tile.pixels),
          message.tile.walkable,
        );
        this.setUi({ tilesVersion: this.ui.tilesVersion + 1 });
        return;
      case "tileCleared":
        this.tiles.delete(tileKey(message.x, message.y));
        this.setUi({ tilesVersion: this.ui.tilesVersion + 1 });
        return;
      case "playerJoined":
        this.others.set(message.player.id, walkerFrom(message.player));
        this.setUi({ playerCount: this.others.size + 1 });
        return;
      case "playerLeft":
        this.others.delete(message.id);
        this.setUi({ playerCount: this.others.size + 1 });
        return;
      case "playerMoved":
        return this.onPlayerMoved(message);
      case "position":
        if (this.me) {
          Object.assign(this.me, {
            x: message.x,
            y: message.y,
            fromX: message.x,
            fromY: message.y,
            dir: message.dir,
            moveStart: 0,
          });
          this.setUi({ position: { x: message.x, y: message.y } });
        }
        return;
      case "libraryAdded":
        this.setUi({ library: [...this.ui.library, message.item] });
        return;
      case "libraryDeleted":
        this.setUi({
          library: this.ui.library.filter((item) => item.id !== message.id),
        });
        return;
      case "error":
        this.showToast(message.message);
        return;
    }
  }

  private onWelcome(message: Extract<ServerMessage, { t: "welcome" }>) {
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ token: message.token, name: message.you.name }),
    );
    this.reconnectAttempt = 0;
    this.tileSize = message.world.tileSize;
    this.tiles.clear();
    for (const tile of message.tiles) {
      this.putTile(tile.x, tile.y, decodePixels(tile.pixels), tile.walkable);
    }
    this.others.clear();
    for (const player of message.players) {
      this.others.set(player.id, walkerFrom(player));
    }
    this.me = walkerFrom(message.you);
    this.setUi({
      status: "online",
      authError: null,
      savedName: message.you.name,
      world: message.world,
      library: message.library,
      position: { x: message.you.x, y: message.you.y },
      playerCount: this.others.size + 1,
      tilesVersion: this.ui.tilesVersion + 1,
    });
  }

  private onPlayerMoved(message: Extract<ServerMessage, { t: "playerMoved" }>) {
    const walker = this.others.get(message.id);
    if (!walker) return;
    const now = performance.now();
    const distance =
      Math.abs(message.x - walker.x) + Math.abs(message.y - walker.y);
    if (distance === 1) {
      // Start the step from wherever the sprite is drawn right now.
      const [rx, ry] = walkerPosition(walker, now);
      walker.fromX = rx;
      walker.fromY = ry;
      // Match the animation to how fast they are actually moving.
      walker.moveDuration = Math.min(
        220,
        Math.max(100, now - walker.moveStart),
      );
      walker.moveStart = now;
      walker.steps++;
    } else if (distance > 1) {
      walker.fromX = message.x;
      walker.fromY = message.y;
      walker.moveStart = 0;
    }
    walker.x = message.x;
    walker.y = message.y;
    walker.dir = message.dir;
  }

  private putTile(
    x: number,
    y: number,
    pixels: Uint8ClampedArray<ArrayBuffer>,
    walkable: boolean,
  ) {
    const key = tileKey(x, y);
    const existing = this.tiles.get(key);
    this.tiles.set(key, {
      x,
      y,
      pixels,
      walkable,
      canvas: pixelsToCanvas(pixels, this.tileSize, existing?.canvas),
    });
  }

  // World queries

  getTile(x: number, y: number): Tile | undefined {
    return this.tiles.get(tileKey(x, y));
  }

  isWalkable(x: number, y: number): boolean {
    return this.getTile(x, y)?.walkable === true;
  }

  // Player actions

  /** Called by the game loop when the local player starts a step. */
  stepTo(x: number, y: number, dir: Dir) {
    this.send({ t: "move", x, y, dir });
    this.setUi({ position: { x, y } });
  }

  face(dir: Dir) {
    this.send({ t: "face", dir });
  }

  // Edit mode

  setMode(mode: Mode) {
    if (mode === this.ui.mode) return;
    if (mode === "play" && this.ui.selected && this.editorDirty) {
      this.setUi({ pending: { kind: "play" } });
      return;
    }
    this.setUi({ mode, selected: null, hovered: null, pending: null });
  }

  toggleMode() {
    this.setMode(this.ui.mode === "play" ? "edit" : "play");
  }

  setHovered(cell: Cell | null) {
    const current = this.ui.hovered;
    if (current?.x === cell?.x && current?.y === cell?.y) return;
    this.setUi({ hovered: cell });
  }

  select(cell: Cell) {
    const current = this.ui.selected;
    if (current?.x === cell.x && current?.y === cell.y) return;
    if (current && this.editorDirty) {
      this.setUi({ pending: { kind: "select", cell } });
      return;
    }
    this.setUi({ selected: cell, pending: null });
  }

  closeEditor() {
    if (this.editorDirty) {
      this.setUi({ pending: { kind: "close" } });
      return;
    }
    this.setUi({ selected: null, pending: null });
  }

  /** The tile editor reports its width so the camera can keep the cell in view. */
  setRightInset(px: number) {
    this.rightInset = px;
  }

  setEditorDirty(dirty: boolean) {
    this.editorDirty = dirty;
  }

  /** Answers the "discard unsaved changes?" question. */
  resolvePending(discard: boolean) {
    const pending = this.ui.pending;
    if (!pending) return;
    if (!discard) {
      this.setUi({ pending: null });
      return;
    }
    this.editorDirty = false;
    if (pending.kind === "select") {
      this.setUi({ selected: pending.cell, pending: null });
    } else if (pending.kind === "close") {
      this.setUi({ selected: null, pending: null });
    } else {
      this.setUi({
        mode: "play",
        selected: null,
        hovered: null,
        pending: null,
      });
    }
  }

  placeTile(
    x: number,
    y: number,
    pixels: Uint8ClampedArray,
    walkable: boolean,
  ) {
    this.send({ t: "setTile", x, y, pixels: encodePixels(pixels), walkable });
  }

  removeTile(x: number, y: number) {
    this.send({ t: "clearTile", x, y });
  }

  saveToLibrary(name: string, pixels: Uint8ClampedArray, walkable: boolean) {
    this.send({
      t: "librarySave",
      name,
      pixels: encodePixels(pixels),
      walkable,
    });
  }

  deleteFromLibrary(id: number) {
    this.send({ t: "libraryDelete", id });
  }
}

function walkerFrom(player: PlayerState): Walker {
  return {
    id: player.id,
    name: player.name,
    hue: playerHue(player.name),
    x: player.x,
    y: player.y,
    dir: player.dir,
    fromX: player.x,
    fromY: player.y,
    moveStart: 0,
    moveDuration: 200,
    steps: 0,
  };
}

/** Where a walker is drawn at `now`, in tile units, and how far into its step it is. */
export function walkerPosition(
  walker: Walker,
  now: number,
): [number, number, number] {
  const t =
    walker.moveDuration > 0
      ? Math.min(1, Math.max(0, (now - walker.moveStart) / walker.moveDuration))
      : 1;
  return [
    walker.fromX + (walker.x - walker.fromX) * t,
    walker.fromY + (walker.y - walker.fromY) * t,
    t,
  ];
}
