import { cellAt } from "../../shared/movement.ts";
import {
  type Arrival,
  type Dir,
  DIR_DELTA,
  isOrigin,
  type Side,
} from "../../shared/protocol.ts";
import { canvasAt } from "./animation.ts";
import { debugStats } from "./debugStats.ts";
import { isTyping } from "./dom.ts";
import { Dust } from "./dust.ts";
import { paintedLayer, readEditorMode } from "./editorMode.ts";
import {
  type Cell,
  type GameClient,
  type Tile,
  tileKey,
  type Walker,
  walkerPosition,
} from "./GameClient.ts";
import {
  drawBubble,
  drawKey,
  KEY_HEIGHT,
  KEY_WIDTH,
} from "./interactionArt.ts";
import { drawLabel } from "./pixelText.ts";
import { hiddenRoof } from "./roofs.ts";
import {
  drawCharacter,
  drawOutline,
  FEET,
  type Frame,
  FRAME_SIZE,
  headTop,
} from "./sprites.ts";
import { Walking } from "./Walking.ts";

/** One foot forward, legs together, the other foot, legs together again. */
const WALK_CYCLE: Frame[] = ["stepA", "between", "stepB", "between"];
/** World pixels walked per frame of the cycle. */
const STRIDE = 16;
/** Without moving for this long, a player stands still. */
const STAND_MS = 100;
/** Walking into something: the legs keep going, slower and without the bob. */
const PUSH_CYCLE: Frame[] = ["stepA", "stand", "stepB", "stand"];
const PUSH_FRAME_MS = 170;
/** Short bumps, like sliding around a corner, don't show it. */
const PUSH_DELAY_MS = 80;
/** Standing at least this long makes the next step kick up dust. */
const DUST_REST_MS = 250;
/** Turning back kicks up dust after at least this many pixels the other way. */
const DUST_TURN_PX = 8;
/** Moves longer than this in one frame are jumps, not steps. */
const DUST_MAX_JUMP = 40;
/** How long a press of the interact key waits for something to interact with. */
const INTERACT_BUFFER_MS = 130;
const PAN_SPEED = 700; // CSS px per second, edit mode arrow keys
const DRAG_THRESHOLD = 4;
/** Two clicks within this time (ms) and distance are a double click. */
const DOUBLE_CLICK_MS = 400;
const DOUBLE_CLICK_DISTANCE = 8;
const MIN_ZOOM = 1;
const MAX_ZOOM = 12;
/** How long the old world takes to go away and the new one to come, in ms. */
const TRAVEL: Record<Arrival, { duration: number; black: number }> = {
  overworld: { duration: 700, black: 200 },
  subworld: { duration: 450, black: 120 },
};
/** How long the black lasts before it says that the world is loading. */
const LOADING_DELAY_MS = 300;
/** The largest blocks when the world pixelates, in world pixels. */
const MAX_BLOCK = 24;

/** Screen pixels per tile pixel by default; 3 shows about a dozen 32px tiles across a laptop screen. */
const DEFAULT_ZOOM = 3;
const ZOOM_KEY = "pixelworld.zoom";

/** Also shown on the key that marks where interacting is possible. */
const INTERACT_KEY = "F";

/** A character with the position and frame it is drawn at right now. */
interface PlacedWalker {
  walker: Walker;
  frame: Frame;
  /** Top left corner of the frame in the scene. */
  sx: number;
  sy: number;
}

const KEY_SIDES: Record<string, Side> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  KeyW: "up",
  KeyS: "down",
  KeyA: "left",
  KeyD: "right",
};

/**
 * Runs the full-screen canvas: input, movement, camera and drawing.
 * World state lives in GameClient; this class only animates and draws it.
 *
 * Everything on the canvas shares one resolution. A world pixel is one pixel of
 * that world's tiles, and the scene is drawn at one canvas pixel per world
 * pixel, at whole positions, then scaled up to the screen in a single step.
 */
export class GameView {
  private readonly canvas: HTMLCanvasElement;
  private readonly screen: CanvasRenderingContext2D;
  /** The visible part of the world at one canvas pixel per world pixel. */
  private readonly scene: CanvasRenderingContext2D;
  /** Used to cut a character's outline to the part under a top layer. */
  private readonly mask: CanvasRenderingContext2D;
  private readonly client: GameClient;
  /** The result of hiddenTops, and what it was computed for. */
  private roof = { hidden: new Set<string>(), for: "" };
  private frame = 0;
  private lastTime = performance.now();
  private dpr = 1;
  /** Device pixels per world pixel. */
  private zoom = 2;
  /** Camera centre in world pixels. */
  private camX = 0;
  private camY = 0;
  /** A short camera animation; with no target it glides back to the player. */
  private glide: {
    fromX: number;
    fromY: number;
    to: { x: number; y: number } | null;
    start: number;
    duration: number;
  } | null = null;
  private lastMode = "play";
  /**
   * Going to another world: the last picture of the old one and where the
   * player was in it, then the new one comes in the same way.
   */
  private travel: {
    arrival: Arrival;
    start: number;
    from: HTMLCanvasElement;
    center: [number, number];
    /** When the new world was there; null while still waiting for it. */
    arrived: number | null;
    /** The trip didn't happen: from when, and how black it was then. */
    back?: { at: number; from: number };
  } | null = null;
  /** Shown in the black while a world takes long to load. */
  private loadingText = "";
  /** A canvas for the effects of travelling. */
  private readonly effect = document.createElement("canvas");
  private lastSelected: Cell | null = null;
  private readonly dust = new Dust();

  // Input
  private readonly walking: Walking;
  /** The last one pressed is at the end. */
  private readonly held = new Set<Side>();
  private shift = false;
  /** The last direction pressed, kept until the game loop has acted on it, so taps shorter than a frame still count. */
  private tap: Side | null = null;
  /** When the interact key was pressed, until it acts or is too old. */
  private interactAt: number | null = null;
  private wasRunning = false;
  /** For double clicks; the cell is the first click's, the camera may glide. */
  private lastClick: { cell: Cell; time: number; x: number; y: number } | null =
    null;
  private pointer: {
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    dragging: boolean;
    pan: boolean;
  } | null = null;

  private readonly cleanup: (() => void)[] = [];

  constructor(canvas: HTMLCanvasElement, client: GameClient) {
    this.canvas = canvas;
    this.screen = canvas.getContext("2d", { alpha: false })!;
    this.scene = document
      .createElement("canvas")
      .getContext("2d", { alpha: false })!;
    const mask = document.createElement("canvas");
    mask.width = FRAME_SIZE;
    mask.height = FRAME_SIZE;
    this.mask = mask.getContext("2d")!;
    this.client = client;
    this.walking = new Walking(client);
    client.onDepart = (arrival) => this.startTravel(arrival, null);
    client.onArrival = (arrival) => this.arrive(arrival);
    client.onStay = () => this.cancelTravel();

    this.resize();
    // Stored in CSS pixels so it survives moving to a screen with another pixel ratio.
    const saved = Number(localStorage.getItem(ZOOM_KEY)) || DEFAULT_ZOOM;
    this.zoom = Math.min(
      MAX_ZOOM,
      Math.max(MIN_ZOOM, Math.round(saved * this.dpr)),
    );
    this.snapCameraToPlayer();
    // The first world comes out of the black the login screen leaves.
    const { duration, black } = TRAVEL.overworld;
    const start = performance.now() - duration - black;
    this.travel = {
      arrival: "overworld",
      start,
      from: document.createElement("canvas"),
      center: [0, 0],
      arrived: start,
    };

    this.listen(window, "resize", () => this.resize());
    this.listen(window, "keydown", (e) => this.onKeyDown(e as KeyboardEvent));
    this.listen(window, "keyup", (e) => this.onKeyUp(e as KeyboardEvent));
    this.listen(window, "blur", () => this.held.clear());
    this.listen(canvas, "pointerdown", (e) =>
      this.onPointerDown(e as PointerEvent),
    );
    this.listen(canvas, "pointermove", (e) =>
      this.onPointerMove(e as PointerEvent),
    );
    this.listen(canvas, "pointerup", (e) =>
      this.onPointerUp(e as PointerEvent),
    );
    this.listen(canvas, "pointercancel", () => (this.pointer = null));
    // Before anything else sees it: the second click of a double click can
    // land on the editor the first one opened.
    this.listen(
      window,
      "pointerdown",
      (e) => this.onAnyPointerDown(e as PointerEvent),
      {
        capture: true,
      },
    );
    this.listen(canvas, "pointerleave", () => {
      if (!this.pointer) this.client.setHovered(null);
    });
    this.listen(canvas, "contextmenu", (e) => e.preventDefault());
    this.listen(canvas, "wheel", (e) => this.onWheel(e as WheelEvent), {
      passive: false,
    });

    this.frame = requestAnimationFrame(this.tick);
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    for (const off of this.cleanup) off();
    this.client.onArrival = null;
    this.client.onDepart = null;
    this.client.onStay = null;
  }

  setLoadingText(text: string) {
    this.loadingText = text;
  }

  private listen(
    target: EventTarget,
    type: string,
    handler: (e: Event) => void,
    options?: AddEventListenerOptions,
  ) {
    target.addEventListener(type, handler, options);
    this.cleanup.push(() => target.removeEventListener(type, handler, options));
  }

  // Sizing and coordinates

  private resize() {
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(window.innerWidth * this.dpr);
    this.canvas.height = Math.round(window.innerHeight * this.dpr);
  }

  /** Where world pixel 0,0 is in the scene. Always a whole world pixel. */
  private origin(): [number, number] {
    return [
      Math.round(this.canvas.width / 2 / this.zoom - this.camX),
      Math.round(this.canvas.height / 2 / this.zoom - this.camY),
    ];
  }

  private cellAt(clientX: number, clientY: number): Cell {
    const [ox, oy] = this.origin();
    const rect = this.canvas.getBoundingClientRect();
    const px = ((clientX - rect.left) * this.dpr) / this.zoom;
    const py = ((clientY - rect.top) * this.dpr) / this.zoom;
    const ts = this.client.tileSize;
    return {
      x: Math.floor((px - ox) / ts),
      y: Math.floor((py - oy) / ts),
    };
  }

  private playerCenter(): [number, number] {
    const me = this.client.me;
    if (!me) return [0, 0];
    // The middle of the character, not of the feet.
    return [me.x, me.y + FRAME_SIZE / 2 - FEET.y];
  }

  private snapCameraToPlayer() {
    [this.camX, this.camY] = this.playerCenter();
  }

  private setZoom(zoom: number, anchorX?: number, anchorY?: number) {
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    if (next === this.zoom) return;
    // Keep the world point under the cursor in place (edit mode).
    if (
      anchorX !== undefined &&
      anchorY !== undefined &&
      this.client.getSnapshot().mode === "edit"
    ) {
      const dx = anchorX * this.dpr - this.canvas.width / 2;
      const dy = anchorY * this.dpr - this.canvas.height / 2;
      this.camX += dx / this.zoom - dx / next;
      this.camY += dy / this.zoom - dy / next;
    }
    this.zoom = next;
    localStorage.setItem(ZOOM_KEY, String(next / this.dpr));
  }

  // Keyboard

  private onKeyDown(e: KeyboardEvent) {
    if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    this.shift = e.shiftKey;
    const side = KEY_SIDES[e.code];
    if (side) {
      e.preventDefault();
      if (!e.repeat) {
        // Re-insert so the most recently pressed side wins.
        this.held.delete(side);
        this.held.add(side);
        this.tap = side;
      }
      return;
    }
    if (e.repeat) return;
    switch (e.code) {
      case `Key${INTERACT_KEY}`:
        // Acts in the game loop, after this frame's turn: a press a moment
        // before there is something to interact with still counts.
        if (this.client.getSnapshot().mode === "play") {
          this.interactAt = performance.now();
        }
        break;
      case "KeyI":
        if (this.client.getSnapshot().mode === "play") {
          this.client.toggleInventory();
        }
        break;
      case "KeyT":
        this.client.toggleMode();
        break;
      case "Escape":
        if (this.client.getSnapshot().mode === "play") {
          this.client.dismissTexts();
        } else {
          this.leaveEditStep();
        }
        break;
      case "Equal":
      case "NumpadAdd":
        this.setZoom(this.zoom + 1);
        break;
      case "Minus":
      case "NumpadSubtract":
        this.setZoom(this.zoom - 1);
        break;
    }
  }

  /** Escape in edit mode. The panels handle it themselves while one is open. */
  private leaveEditStep() {
    const { itemView } = this.client.getSnapshot();
    if (itemView?.view === "placing") this.client.openItems(itemView.id);
    else this.client.setMode("play");
  }

  private onKeyUp(e: KeyboardEvent) {
    this.shift = e.shiftKey;
    const side = KEY_SIDES[e.code];
    if (side) this.held.delete(side);
  }

  /** Two keys make a diagonal. Of opposite keys, the last one pressed counts. */
  private heldDir(): Dir | undefined {
    let dx = 0;
    let dy = 0;
    for (const side of this.held) {
      if (DIR_DELTA[side].dx) dx = DIR_DELTA[side].dx;
      else dy = DIR_DELTA[side].dy;
    }
    const dirs = Object.keys(DIR_DELTA) as Dir[];
    return dirs.find(
      (dir) => DIR_DELTA[dir].dx === dx && DIR_DELTA[dir].dy === dy,
    );
  }

  // Pointer, edit mode only: click selects a cell, drag pans (right/middle drag always pans)

  private onPointerDown(e: PointerEvent) {
    if (this.client.getSnapshot().mode !== "edit") return;
    const pan = e.button === 1 || e.button === 2;
    this.canvas.setPointerCapture(e.pointerId);
    this.pointer = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      dragging: false,
      pan,
    };
  }

  /** A second click on a cell that is now under a panel still counts. */
  private onAnyPointerDown(e: PointerEvent) {
    const last = this.lastClick;
    if (!last || e.target === this.canvas || e.button !== 0) return;
    const soon = performance.now() - last.time < DOUBLE_CLICK_MS;
    const near =
      Math.hypot(e.clientX - last.x, e.clientY - last.y) <=
      DOUBLE_CLICK_DISTANCE;
    if (!soon || !near) return;
    this.lastClick = null;
    e.preventDefault();
    e.stopPropagation();
    // Nor does the click that follows reach the panel.
    const swallow = (click: Event) => {
      click.stopPropagation();
      click.preventDefault();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    window.setTimeout(
      () => window.removeEventListener("click", swallow, { capture: true }),
      DOUBLE_CLICK_MS,
    );
    this.client.doubleClickCell(last.cell);
  }

  private onPointerMove(e: PointerEvent) {
    if (this.client.getSnapshot().mode === "edit") {
      this.client.setHovered(this.cellAt(e.clientX, e.clientY));
    }
    const p = this.pointer;
    if (!p || p.id !== e.pointerId) return;
    if (
      !p.dragging &&
      Math.hypot(e.clientX - p.startX, e.clientY - p.startY) > DRAG_THRESHOLD
    ) {
      p.dragging = true;
    }
    if (p.dragging) {
      this.lastClick = null;
      this.glide = null;
      this.camX -= ((e.clientX - p.lastX) * this.dpr) / this.zoom;
      this.camY -= ((e.clientY - p.lastY) * this.dpr) / this.zoom;
    }
    p.lastX = e.clientX;
    p.lastY = e.clientY;
    this.canvas.style.cursor = p.dragging ? "grabbing" : "";
  }

  private onPointerUp(e: PointerEvent) {
    const p = this.pointer;
    if (!p || p.id !== e.pointerId) return;
    this.pointer = null;
    this.canvas.style.cursor = "";
    if (p.pan) this.lastClick = null;
    if (p.dragging || p.pan || this.client.getSnapshot().mode !== "edit") {
      return;
    }
    const last = this.lastClick;
    const now = performance.now();
    const near =
      last &&
      Math.hypot(e.clientX - last.x, e.clientY - last.y) <=
        DOUBLE_CLICK_DISTANCE;
    if (last && near && now - last.time < DOUBLE_CLICK_MS) {
      this.lastClick = null;
      this.client.doubleClickCell(last.cell);
      return;
    }
    const cell = this.cellAt(e.clientX, e.clientY);
    this.lastClick = { cell, time: now, x: e.clientX, y: e.clientY };
    this.client.clickCell(cell);
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault();
    if (Math.abs(e.deltaY) < 1) return;
    this.setZoom(this.zoom + (e.deltaY < 0 ? 1 : -1), e.clientX, e.clientY);
  }

  // Simulation

  private tick = (now: number) => {
    if (import.meta.env.DEV) debugStats.frame(now);
    const dt = Math.min(0.1, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.update(now, dt);
    this.render(now);
    this.frame = requestAnimationFrame(this.tick);
  };

  private update(now: number, dt: number) {
    const ui = this.client.getSnapshot();
    const me = this.client.me;

    // Mode switches and selections move the camera.
    if (ui.mode !== this.lastMode) {
      if (ui.mode === "play") this.startGlide(null, now, 250);
      this.lastMode = ui.mode;
    }
    if (ui.selected && ui.selected !== this.lastSelected) {
      this.revealCell(ui.selected, now);
    }
    this.lastSelected = ui.selected;

    if (!me) {
      this.interactAt = null;
      return;
    }
    const startsRunning = this.shift && !this.wasRunning;
    this.wasRunning = this.shift;
    this.countSteps(now);
    if (this.travel) {
      // Arriving: the camera is where the player is, nobody walks yet.
      this.walking.stop(now);
      this.tap = null;
      this.glide = null;
      this.dust.clear();
      this.snapCameraToPlayer();
      // A press in the black never carries into the new world.
      if (this.worldShows(now)) this.tryInteract(now);
      else this.interactAt = null;
      return;
    }

    if (ui.mode === "edit") {
      this.walking.stop(now);
      this.tap = null; // arrow keys pan the camera here, they shouldn't walk later
      this.interactAt = null;
      const dir = this.heldDir();
      if (dir) {
        this.glide = null;
        const step = (PAN_SPEED * dt * this.dpr) / this.zoom;
        this.camX += DIR_DELTA[dir].dx * step;
        this.camY += DIR_DELTA[dir].dy * step;
      }
      if (this.glide?.to)
        this.followGlide(this.glide.to.x, this.glide.to.y, now);
      return;
    }

    const dir = this.heldDir() ?? this.tap ?? undefined;
    this.tap = null;
    this.walking.update(me, dir, this.shift, now, dt);
    this.tryInteract(now);
    if (startsRunning && me.walked > 0 && now - me.movedAt < STAND_MS) {
      const { dx, dy } = DIR_DELTA[me.dir];
      this.dust.kick(me.x, me.y, dx, dy, false, now);
    }

    // Play mode: the camera follows the player, gliding back after edit mode.
    const [px, py] = this.playerCenter();
    if (this.glide) {
      this.followGlide(px, py, now);
    } else {
      this.camX = px;
      this.camY = py;
    }
  }

  /** Interacts if the key was pressed a moment ago and there is something now. */
  private tryInteract(now: number) {
    if (this.interactAt === null) return;
    if (now - this.interactAt > INTERACT_BUFFER_MS) this.interactAt = null;
    else if (this.client.interact()) this.interactAt = null;
  }

  private startGlide(
    to: { x: number; y: number } | null,
    now: number,
    duration: number,
  ) {
    this.glide = {
      fromX: this.camX,
      fromY: this.camY,
      to,
      start: now,
      duration,
    };
  }

  private followGlide(toX: number, toY: number, now: number) {
    const glide = this.glide!;
    const t = Math.min(1, (now - glide.start) / glide.duration);
    const ease = 1 - (1 - t) ** 3;
    this.camX = glide.fromX + (toX - glide.fromX) * ease;
    this.camY = glide.fromY + (toY - glide.fromY) * ease;
    if (t >= 1) this.glide = null;
  }

  private allWalkers(): Walker[] {
    const { me, others } = this.client;
    return me ? [...others.values(), me] : [...others.values()];
  }

  /**
   * Measures how far everyone went, which decides how their legs are drawn,
   * and kicks up dust where they start or turn back. Only from positions, so
   * everyone sees the same for other players too.
   */
  private countSteps(now: number) {
    for (const walker of this.allWalkers()) {
      const [x, y] = walkerPosition(walker, now);
      const dx = x - walker.lastX;
      const dy = y - walker.lastY;
      const distance = Math.hypot(dx, dy);
      if (distance > 0) {
        if (distance <= DUST_MAX_JUMP) this.kickDust(walker, x, y, dx, dy, now);
        walker.walked += distance;
        walker.movedAt = now;
      } else {
        const still = now - walker.movedAt;
        if (still > STAND_MS) walker.walked = 0;
        if (still > DUST_REST_MS) walker.streakX = walker.streakY = 0;
      }
      walker.lastX = x;
      walker.lastY = y;
    }
  }

  private kickDust(
    walker: Walker,
    x: number,
    y: number,
    dx: number,
    dy: number,
    now: number,
  ) {
    const sx = Math.sign(dx);
    const sy = Math.sign(dy);
    const rested = now - walker.movedAt > DUST_REST_MS;
    let turned = false;
    if (sx && Math.sign(walker.streakX) === -sx) {
      turned ||= Math.abs(walker.streakX) >= DUST_TURN_PX;
      walker.streakX = 0;
    }
    if (sy && Math.sign(walker.streakY) === -sy) {
      turned ||= Math.abs(walker.streakY) >= DUST_TURN_PX;
      walker.streakY = 0;
    }
    walker.streakX += dx;
    walker.streakY += dy;
    if (rested || turned) {
      this.dust.kick(Math.round(x), Math.round(y), sx, sy, !rested, now);
    }
  }

  /** Glides the camera so the selected cell isn't hidden behind the editor. */
  private revealCell(cell: Cell, now: number) {
    const ts = this.client.tileSize;
    const visibleW = this.canvas.width - this.client.rightInset * this.dpr;
    const [ox, oy] = this.origin();
    const left = (ox + cell.x * ts) * this.zoom;
    const top = (oy + cell.y * ts) * this.zoom;
    const size = ts * this.zoom;
    const margin = 24 * this.dpr;
    const fits =
      left >= margin &&
      left + size <= visibleW - margin &&
      top >= margin &&
      top + size <= this.canvas.height - margin;
    if (fits) return;
    const targetX =
      (cell.x + 0.5) * ts + (this.canvas.width / 2 - visibleW / 2) / this.zoom;
    const targetY = (cell.y + 0.5) * ts;
    this.startGlide({ x: targetX, y: targetY }, now, 300);
  }

  // Drawing. Everything below draws into the scene, in world pixels.

  private render(now: number) {
    const { canvas, client, scene, screen, zoom } = this;
    const ui = client.getSnapshot();
    const edit = ui.mode === "edit";
    const ts = client.tileSize;
    const [ox, oy] = this.origin();

    const width = Math.ceil(canvas.width / zoom);
    const height = Math.ceil(canvas.height / zoom);
    if (scene.canvas.width !== width || scene.canvas.height !== height) {
      scene.canvas.width = width;
      scene.canvas.height = height;
    }
    scene.fillStyle = "#000";
    scene.fillRect(0, 0, width, height);

    const x0 = Math.floor(-ox / ts);
    const y0 = Math.floor(-oy / ts);
    const x1 = Math.ceil((width - ox) / ts);
    const y1 = Math.ceil((height - oy) / ts);

    const visible = [...client.tiles.values()].filter(
      ({ x, y }) => x >= x0 && x <= x1 && y >= y0 && y <= y1,
    );
    // Animations follow the clock, not the time since the page loaded.
    const clock = Date.now();
    for (const tile of visible) {
      scene.drawImage(
        canvasAt(tile, clock),
        ox + tile.x * ts,
        oy + tile.y * ts,
      );
    }

    for (const { x, y, itemId } of client.placedItems.values()) {
      const item = client.itemCanvases.get(itemId);
      const inView = x >= x0 && x <= x1 && y >= y0 && y <= y1;
      if (item && inView) scene.drawImage(item, ox + x * ts, oy + y * ts);
    }
    this.dust.draw(scene, ox, oy, now);

    const walkers = this.placeWalkers(now, ox, oy);
    const hidden = this.hiddenTops();
    const tops = visible.filter(
      ({ x, y, top }) => top && !hidden.has(tileKey(x, y)),
    );
    // Top layers that stand somewhere are drawn in order with the characters,
    // by their foot line and the characters' feet: the ones in front cover the
    // others. Roofs come after all of them.
    const standing = [
      ...walkers.map((placed) => ({ placed, at: placed.sy + FEET.y })),
      ...tops
        .filter((tile) => tile.footLine !== null)
        .map((tile) => ({ tile, at: oy + tile.y * ts + tile.footLine! })),
    ].sort(
      (a, b) => a.at - b.at || ("tile" in a ? -1 : 0) - ("tile" in b ? -1 : 0),
    );
    for (const entry of standing) {
      if ("tile" in entry) {
        const { x, y, top } = entry.tile;
        scene.drawImage(canvasAt(top!, clock), ox + x * ts, oy + y * ts);
      } else {
        const { walker, frame, sx, sy } = entry.placed;
        drawCharacter(scene, walker.character, walker.dir, frame, sx, sy);
      }
    }
    for (const { x, y, top, footLine } of tops) {
      if (footLine === null)
        scene.drawImage(canvasAt(top!, clock), ox + x * ts, oy + y * ts);
    }
    for (const placed of walkers) {
      this.drawCoveredOutline(placed, hidden, ox, oy, ts, clock);
    }

    if (edit) {
      for (const tile of visible) this.drawEditMarks(tile, ox, oy, ts);
      scene.fillStyle = "rgba(255,255,255,0.09)";
      scene.beginPath();
      for (let x = x0; x <= x1; x++) scene.rect(ox + x * ts, 0, 1, height);
      for (let y = y0; y <= y1; y++) scene.rect(0, oy + y * ts, width, 1);
      scene.fill();
    }

    for (const { walker, sx, sy } of walkers) {
      if (walker === client.me) continue;
      const labelY = sy + headTop(walker.character) - 1;
      drawLabel(scene, walker.name, sx + FRAME_SIZE / 2, labelY);
    }
    if (!edit) this.drawInteractionIndicator(now, ox, oy, ts);
    // Above the tile, or above a character standing on it if that is taller.
    const lift = Math.max(0, Math.round((FRAME_SIZE - ts) / 2));
    for (const text of client.texts.values()) {
      const center = ox + (text.x + 0.5) * ts;
      drawBubble(scene, text, center, oy + text.y * ts - lift);
    }

    if (edit && ui.hovered && !this.pointer?.dragging) {
      if (ui.itemView?.view === "placing") {
        const { x, y } = ui.hovered;
        const item = client.itemCanvases.get(ui.itemView.id)!;
        scene.globalAlpha = 0.5;
        scene.drawImage(item, ox + x * ts, oy + y * ts);
        scene.globalAlpha = 1;
      }
      this.drawCellOutline(ui.hovered, ox, oy, ts, "rgba(255,255,255,0.9)");
    }
    if (edit && ui.selected) {
      const pulse = 0.65 + 0.35 * Math.sin(now / 180);
      const color = `rgba(246,196,69,${pulse})`;
      this.drawCellOutline(ui.selected, ox, oy, ts, color);
    }

    if (this.travel) this.drawTravel(now, ox, oy);

    screen.imageSmoothingEnabled = false;
    screen.drawImage(scene.canvas, 0, 0, width * zoom, height * zoom);
  }

  // Travelling

  /** `arrived` is null when leaving before the new world is there. */
  private startTravel(arrival: Arrival, arrived: number | null) {
    const from = document.createElement("canvas");
    from.width = this.scene.canvas.width;
    from.height = this.scene.canvas.height;
    from.getContext("2d")!.drawImage(this.scene.canvas, 0, 0);
    const start = performance.now();
    this.travel = {
      arrival,
      start,
      from,
      center: this.playerInScene(...this.origin()),
      arrived: arrived ?? null,
    };
  }

  /** The new world is there: it comes in once the old one has gone. */
  private arrive(arrival: Arrival) {
    const now = performance.now();
    const travel = this.travel;
    if (travel && travel.arrived === null && !travel.back) {
      // Both effects are all black in the middle, so either can come in.
      travel.arrival = arrival;
      travel.arrived = now;
    } else {
      this.startTravel(arrival, now);
    }
  }

  /** The old world comes back from as far as it had gone. */
  private cancelTravel() {
    const travel = this.travel;
    if (!travel || travel.arrived !== null || travel.back) return;
    const now = performance.now();
    const { duration } = TRAVEL[travel.arrival];
    travel.back = {
      at: now,
      from: Math.min(1, (now - travel.start) / duration),
    };
  }

  /** Where the middle of the own character is in the scene. */
  private playerInScene(ox: number, oy: number): [number, number] {
    const [x, y] = this.playerCenter();
    return [ox + Math.round(x), oy + Math.round(y)];
  }

  /**
   * The old world goes away, a moment of black, then the new one comes:
   * between overworlds it pixelates into the dark, within one an iris closes
   * around the player and opens again where they arrive.
   */
  private drawTravel(now: number, ox: number, oy: number) {
    const travel = this.travel!;
    const { scene } = this;
    const { width, height } = scene.canvas;
    const { duration, black } = TRAVEL[travel.arrival];
    const t = now - travel.start;
    // 0 is the world as it is, 1 all black.
    let amount: number;
    let center: [number, number];
    if (travel.back) {
      // Still the old world, which comes back.
      amount = travel.back.from - (now - travel.back.at) / duration;
      center = this.playerInScene(ox, oy);
    } else if (t < duration) {
      scene.drawImage(travel.from, 0, 0);
      amount = t / duration;
      center = travel.center;
    } else {
      // Black for a moment, and for as long as the new world takes.
      const comesIn = this.comesIn();
      amount = now < comesIn ? 1 : 1 - (now - comesIn) / duration;
      center = now < comesIn ? travel.center : this.playerInScene(ox, oy);
    }
    if (amount <= 0) {
      this.travel = null;
      return;
    }
    if (travel.arrival === "overworld") this.pixelate(amount, width, height);
    else this.iris(amount, center, width, height);
    const waiting = travel.arrived === null && !travel.back;
    if (waiting && t > duration + black + LOADING_DELAY_MS) {
      drawLabel(scene, this.loadingText, width / 2, height / 2 + 4);
    }
  }

  /** When the new world starts to show: after a moment of black, once it is there. */
  private comesIn(): number {
    const travel = this.travel!;
    const { duration, black } = TRAVEL[travel.arrival];
    return Math.max(
      travel.start + duration + black,
      travel.arrived ?? Infinity,
    );
  }

  /** Whether the world the player is in can be seen, at least partly. */
  private worldShows(now: number): boolean {
    const travel = this.travel;
    if (!travel) return true;
    if (travel.back || travel.arrived === null) return false;
    return now >= this.comesIn();
  }

  /** Larger and larger blocks of the scene, darker and darker. */
  private pixelate(amount: number, width: number, height: number) {
    const { scene, effect } = this;
    const block = 1 + Math.round(amount * amount * MAX_BLOCK);
    if (block > 1) {
      effect.width = Math.ceil(width / block);
      effect.height = Math.ceil(height / block);
      const small = effect.getContext("2d")!;
      small.imageSmoothingEnabled = true;
      small.drawImage(scene.canvas, 0, 0, effect.width, effect.height);
      scene.imageSmoothingEnabled = false;
      scene.drawImage(
        effect,
        0,
        0,
        effect.width * block,
        effect.height * block,
      );
    }
    // In steps, like an old screen.
    scene.fillStyle = `rgba(0,0,0,${Math.round(amount * 8) / 8})`;
    scene.fillRect(0, 0, width, height);
  }

  /** Black outside a circle around the player, row by row in whole pixels. */
  private iris(
    amount: number,
    [cx, cy]: [number, number],
    width: number,
    height: number,
  ) {
    const { scene } = this;
    const reach = Math.hypot(
      Math.max(cx, width - cx),
      Math.max(cy, height - cy),
    );
    // Two pixels at a time, so it moves in visible steps.
    const radius = Math.round(((1 - amount) * reach) / 2) * 2;
    scene.fillStyle = "#000";
    for (let y = 0; y < height; y++) {
      const dy = y + 0.5 - cy;
      if (Math.abs(dy) >= radius) {
        scene.fillRect(0, y, width, 1);
        continue;
      }
      const half = Math.round(Math.sqrt(radius * radius - dy * dy));
      scene.fillRect(0, y, Math.max(0, cx - half), 1);
      scene.fillRect(cx + half, y, Math.max(0, width - cx - half), 1);
    }
  }

  /**
   * The cells whose top layer isn't drawn: what hiddenRoof returns for the
   * player, except for the selected cell, which always shows all its layers.
   */
  private hiddenTops(): Set<string> {
    const { me, tiles, tileSize } = this.client;
    const { layer, selected, tilesVersion } = this.client.getSnapshot();
    // While painting a roof it has to be visible, even from inside the house.
    const paintsTop =
      selected &&
      layer === "top" &&
      paintedLayer(
        this.client.getTile(selected.x, selected.y),
        isOrigin(selected.x, selected.y),
        layer,
        readEditorMode(),
      ) === "top";
    const under = me && !paintsTop ? cellAt(me, tileSize) : null;
    const keyOf = (cell: Cell | null) => cell && tileKey(cell.x, cell.y);
    const key = `${tilesVersion} ${keyOf(under)} ${keyOf(selected)}`;
    if (this.roof.for !== key) {
      const hidden = under ? hiddenRoof(tiles, under) : new Set<string>();
      if (selected) hidden.delete(tileKey(selected.x, selected.y));
      this.roof = { hidden, for: key };
    }
    return this.roof.hidden;
  }

  /** Shows where a character is when something on a top layer covers it. */
  private drawCoveredOutline(
    { walker, frame, sx, sy }: PlacedWalker,
    hidden: Set<string>,
    ox: number,
    oy: number,
    ts: number,
    clock: number,
  ) {
    const { client, mask, scene } = this;
    const left = sx - ox;
    const top = sy - oy;
    const feet = top + FEET.y;
    mask.clearRect(0, 0, FRAME_SIZE, FRAME_SIZE);
    let covered = false;
    const lastX = Math.floor((left + FRAME_SIZE - 1) / ts);
    const lastY = Math.floor((top + FRAME_SIZE - 1) / ts);
    for (let y = Math.floor(top / ts); y <= lastY; y++) {
      for (let x = Math.floor(left / ts); x <= lastX; x++) {
        const tile = client.getTile(x, y);
        if (!tile?.top || hidden.has(tileKey(x, y))) continue;
        // Drawn behind the character, so it doesn't cover it.
        if (tile.footLine !== null && feet >= y * ts + tile.footLine) continue;
        const canvas = canvasAt(tile.top, clock);
        mask.drawImage(canvas, x * ts - left, y * ts - top);
        covered = true;
      }
    }
    if (!covered) return;
    // Keeps the outline only where the top layer is, as strong as it is opaque.
    mask.globalCompositeOperation = "source-in";
    drawOutline(mask, walker.character, walker.dir, frame, 0, 0);
    mask.globalCompositeOperation = "source-over";
    scene.drawImage(mask.canvas, sx, sy);
  }

  private drawEditMarks(tile: Tile, ox: number, oy: number, ts: number) {
    const sx = ox + tile.x * ts;
    const sy = oy + tile.y * ts;
    if (tile.hitboxCanvas) this.scene.drawImage(tile.hitboxCanvas, sx, sy);
    else if (!tile.walkable) this.drawBlocked(sx, sy, ts);
    if (tile.interaction) {
      const mark = tile.interaction.kind === "portal" ? "O" : "!";
      drawLabel(this.scene, mark, sx + ts - 3, sy + 8);
    }
  }

  /** Tints a tile you can't walk on and puts a small "×" in its corner. */
  private drawBlocked(sx: number, sy: number, ts: number) {
    const { scene } = this;
    scene.fillStyle = "rgba(224, 60, 60, 0.18)";
    scene.fillRect(sx, sy, ts, ts);
    const margin = Math.round(ts * 0.08);
    const last = Math.round(ts * 0.18);
    scene.fillStyle = "rgba(240, 80, 80, 0.85)";
    scene.beginPath();
    for (let i = 0; i <= last; i++) {
      scene.rect(sx + margin + i, sy + margin + i, 1, 1);
      scene.rect(sx + margin + last - i, sy + margin + i, 1, 1);
    }
    scene.fill();
  }

  private drawCellOutline(
    cell: Cell,
    ox: number,
    oy: number,
    ts: number,
    color: string,
  ) {
    const { scene } = this;
    scene.strokeStyle = color;
    scene.lineWidth = 1;
    // Just outside the cell, so it doesn't cover pixels that are being painted.
    // The half pixel makes the line fill exactly one row of pixels.
    scene.strokeRect(
      ox + cell.x * ts - 0.5,
      oy + cell.y * ts - 0.5,
      ts + 1,
      ts + 1,
    );
  }

  /** Shows the interact key on the cell it would use, above everything in the world. */
  private drawInteractionIndicator(
    now: number,
    ox: number,
    oy: number,
    ts: number,
  ) {
    const { me } = this.client;
    if (!me) return;
    const target = this.client.getInteractionTarget();
    if (!target) return;
    for (const { x, y } of this.client.texts.values()) {
      if (x === target.x && y === target.y) return;
    }

    // Always in the middle of the cell it triggers, so it is clear which one.
    const left = target.x * ts + Math.round((ts - KEY_WIDTH) / 2);
    const top = target.y * ts + Math.round((ts - KEY_HEIGHT) / 2);
    const bob = Math.floor(now / 400) % 2;
    drawKey(this.scene, INTERACT_KEY, ox + left, oy + top - bob);
  }

  /** All characters in drawing order: the ones further down cover the others. */
  private placeWalkers(now: number, ox: number, oy: number): PlacedWalker[] {
    const pushing = this.walking.pushingFor(now) - PUSH_DELAY_MS;
    const push =
      pushing >= 0
        ? PUSH_CYCLE[Math.floor(pushing / PUSH_FRAME_MS) % PUSH_CYCLE.length]
        : null;
    return this.allWalkers()
      .map((walker) => {
        const [x, y] = walkerPosition(walker, now);
        const step = Math.floor(walker.walked / STRIDE) % WALK_CYCLE.length;
        const walking =
          walker.walked > 0 ? WALK_CYCLE[step] : ("stand" as const);
        return {
          walker,
          // Only the own player is known to walk into something.
          frame: walker === this.client.me ? (push ?? walking) : walking,
          sx: ox + Math.round(x) - FEET.x,
          sy: oy + Math.round(y) - FEET.y,
        };
      })
      .sort((a, b) => a.sy - b.sy);
  }
}
