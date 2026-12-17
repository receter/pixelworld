import { type Dir, DIR_DELTA } from "../../shared/protocol.ts";
import { isTyping } from "./dom.ts";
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
  type Frame,
  FRAME_SIZE,
  HEAD_TOP,
} from "./sprites.ts";

const WALK_MS = 200;
const RUN_MS = 115;
/** Tapping a new direction turns in place; holding it this long starts walking. */
const TURN_MS = 90;
const PAN_SPEED = 700; // CSS px per second, edit mode arrow keys
const DRAG_THRESHOLD = 4;
const MIN_ZOOM = 1;
const MAX_ZOOM = 12;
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

const KEY_DIRS: Record<string, Dir> = {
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
  /** The result of hiddenRoof, and what it was computed for. */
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
  private lastSelected: Cell | null = null;

  // Input
  private held = new Map<Dir, number>();
  private shift = false;
  private turnUntil = 0;
  /** The last direction pressed, kept until the game loop has acted on it, so taps shorter than a frame still count. */
  private tap: Dir | null = null;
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

    this.resize();
    // Stored in CSS pixels so it survives moving to a screen with another pixel ratio.
    const saved = Number(localStorage.getItem(ZOOM_KEY)) || DEFAULT_ZOOM;
    this.zoom = Math.min(
      MAX_ZOOM,
      Math.max(MIN_ZOOM, Math.round(saved * this.dpr)),
    );
    this.snapCameraToPlayer();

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

  /** The top left world pixel of the tile a walker is on, and its step progress. */
  private walkerPixel(walker: Walker, now: number): [number, number, number] {
    const [x, y, t] = walkerPosition(walker, now);
    const ts = this.client.tileSize;
    return [Math.round(x * ts), Math.round(y * ts), t];
  }

  private playerCenter(now: number): [number, number] {
    const me = this.client.me;
    if (!me) return [0, 0];
    // Based on the rounded position, so the player never jitters on screen.
    const [x, y] = this.walkerPixel(me, now);
    const half = this.client.tileSize / 2;
    return [x + half, y + half];
  }

  private snapCameraToPlayer() {
    [this.camX, this.camY] = this.playerCenter(performance.now());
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
    const dir = KEY_DIRS[e.code];
    if (dir) {
      e.preventDefault();
      if (!e.repeat) {
        // Re-insert so the most recently pressed direction wins.
        this.held.delete(dir);
        this.held.set(dir, performance.now());
        this.tap = dir;
      }
      return;
    }
    if (e.repeat) return;
    switch (e.code) {
      case `Key${INTERACT_KEY}`:
        if (this.client.getSnapshot().mode === "play") this.client.interact();
        break;
      case "KeyT":
        this.client.toggleMode();
        break;
      case "Escape":
        // With the tile editor open, the editor handles Escape itself.
        if (this.client.getSnapshot().mode === "play") {
          this.client.dismissTexts();
        } else if (!this.client.getSnapshot().selected) {
          this.client.setMode("play");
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

  private onKeyUp(e: KeyboardEvent) {
    this.shift = e.shiftKey;
    const dir = KEY_DIRS[e.code];
    if (dir) this.held.delete(dir);
  }

  private heldDir(): Dir | undefined {
    let last: Dir | undefined;
    for (const dir of this.held.keys()) last = dir;
    return last;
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
    if (!p.dragging && !p.pan && this.client.getSnapshot().mode === "edit") {
      this.client.select(this.cellAt(e.clientX, e.clientY));
    }
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault();
    if (Math.abs(e.deltaY) < 1) return;
    this.setZoom(this.zoom + (e.deltaY < 0 ? 1 : -1), e.clientX, e.clientY);
  }

  // Simulation

  private tick = (now: number) => {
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

    if (!me) return;

    if (ui.mode === "edit") {
      this.tap = null; // arrow keys pan the camera here, they shouldn't walk later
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

    this.updateWalking(me, now);

    // Play mode: the camera follows the player, gliding back after edit mode.
    const [px, py] = this.playerCenter(now);
    if (this.glide) {
      this.followGlide(px, py, now);
    } else {
      this.camX = px;
      this.camY = py;
    }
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

  private updateWalking(me: Walker, now: number) {
    const stepEnd = me.moveStart + me.moveDuration;
    const moving = now < stepEnd;
    if (moving) return;
    const justArrived = me.fromX !== me.x || me.fromY !== me.y;
    if (justArrived) {
      me.fromX = me.x;
      me.fromY = me.y;
    }

    const dir = this.heldDir() ?? this.tap;
    this.tap = null;
    if (!dir) return;

    // From a standstill, a new direction first turns the player around.
    if (!justArrived && dir !== me.dir) {
      me.dir = dir;
      this.client.face(dir);
      this.turnUntil = now + TURN_MS;
      return;
    }
    if (now < this.turnUntil) return;

    const tx = me.x + DIR_DELTA[dir].dx;
    const ty = me.y + DIR_DELTA[dir].dy;
    if (!this.client.isWalkable(tx, ty)) {
      if (dir !== me.dir) {
        me.dir = dir;
        this.client.face(dir);
      }
      return;
    }
    // Chain steps back to back so holding a key walks without hitches.
    me.moveStart = justArrived && now - stepEnd < 50 ? stepEnd : now;
    me.moveDuration = this.shift ? RUN_MS : WALK_MS;
    me.fromX = me.x;
    me.fromY = me.y;
    me.x = tx;
    me.y = ty;
    me.dir = dir;
    me.steps++;
    this.client.stepTo(tx, ty, dir);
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
    for (const { x, y, canvas } of visible) {
      scene.drawImage(canvas, ox + x * ts, oy + y * ts);
    }

    const walkers = this.placeWalkers(now, ox, oy, ts);
    for (const { walker, frame, sx, sy } of walkers) {
      drawCharacter(scene, walker.dir, frame, sx, sy);
    }

    const hidden = this.hiddenTops();
    for (const { x, y, top } of visible) {
      if (!top || hidden.has(tileKey(x, y))) continue;
      scene.drawImage(top.canvas, ox + x * ts, oy + y * ts);
    }
    for (const placed of walkers) {
      this.drawCoveredOutline(placed, hidden, ox, oy, ts);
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
      drawLabel(scene, walker.name, sx + FRAME_SIZE / 2, sy + HEAD_TOP - 1);
    }
    if (!edit) this.drawInteractionIndicator(now, ox, oy, ts);
    // Above the tile, or above a character standing on it if that is taller.
    const lift = Math.max(0, Math.round((FRAME_SIZE - ts) / 2));
    for (const text of client.texts.values()) {
      const center = ox + (text.x + 0.5) * ts;
      drawBubble(scene, text, center, oy + text.y * ts - lift);
    }

    if (edit && ui.hovered && !this.pointer?.dragging) {
      this.drawCellOutline(ui.hovered, ox, oy, ts, "rgba(255,255,255,0.9)");
    }
    if (edit && ui.selected) {
      const pulse = 0.65 + 0.35 * Math.sin(now / 180);
      const color = `rgba(246,196,69,${pulse})`;
      this.drawCellOutline(ui.selected, ox, oy, ts, color);
    }

    screen.imageSmoothingEnabled = false;
    screen.drawImage(scene.canvas, 0, 0, width * zoom, height * zoom);
  }

  /** The cells whose top layer isn't drawn, see hiddenRoof. */
  private hiddenTops(): Set<string> {
    const { me, tiles } = this.client;
    const { layer, mode, selected, tilesVersion } = this.client.getSnapshot();
    // While painting a roof it has to be visible, even from inside the house.
    const paintingTop = mode === "edit" && selected && layer === "top";
    const key =
      me && !paintingTop ? `${tilesVersion} ${tileKey(me.x, me.y)}` : "";
    if (this.roof.for !== key) {
      this.roof = {
        hidden: me && key ? hiddenRoof(tiles, me) : new Set(),
        for: key,
      };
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
  ) {
    const { client, mask, scene } = this;
    const left = sx - ox;
    const top = sy - oy;
    mask.clearRect(0, 0, FRAME_SIZE, FRAME_SIZE);
    let covered = false;
    const lastX = Math.floor((left + FRAME_SIZE - 1) / ts);
    const lastY = Math.floor((top + FRAME_SIZE - 1) / ts);
    for (let y = Math.floor(top / ts); y <= lastY; y++) {
      for (let x = Math.floor(left / ts); x <= lastX; x++) {
        const tile = client.getTile(x, y);
        if (!tile?.top || hidden.has(tileKey(x, y))) continue;
        mask.drawImage(tile.top.canvas, x * ts - left, y * ts - top);
        covered = true;
      }
    }
    if (!covered) return;
    // Keeps the outline only where the top layer is, as strong as it is opaque.
    mask.globalCompositeOperation = "source-in";
    drawOutline(mask, walker.dir, frame, 0, 0);
    mask.globalCompositeOperation = "source-over";
    scene.drawImage(mask.canvas, sx, sy);
  }

  private drawEditMarks(tile: Tile, ox: number, oy: number, ts: number) {
    const sx = ox + tile.x * ts;
    const sy = oy + tile.y * ts;
    if (!tile.walkable) this.drawBlocked(sx, sy, ts);
    if (tile.interaction) drawLabel(this.scene, "!", sx + ts - 3, sy + 8);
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

  /** Shows the interact key where it can be used: on the faced tile, or over the player. */
  private drawInteractionIndicator(
    now: number,
    ox: number,
    oy: number,
    ts: number,
  ) {
    const { me } = this.client;
    if (!me || now < me.moveStart + me.moveDuration) return;
    const target = this.client.getInteractionTarget();
    if (!target) return;
    for (const { x, y } of this.client.texts.values()) {
      if (x === target.x && y === target.y) return;
    }

    const x = ox + target.x * ts + Math.round((ts - KEY_WIDTH) / 2);
    const standing = target.x === me.x && target.y === me.y;
    const headTop = Math.round((ts - FRAME_SIZE) / 2) + HEAD_TOP;
    const y = standing
      ? headTop - KEY_HEIGHT - 2
      : Math.round((ts - KEY_HEIGHT) / 2);
    const bob = Math.floor(now / 400) % 2;
    drawKey(this.scene, INTERACT_KEY, x, oy + target.y * ts + y - bob);
  }

  /** All characters in drawing order: the ones further down cover the others. */
  private placeWalkers(
    now: number,
    ox: number,
    oy: number,
    ts: number,
  ): PlacedWalker[] {
    const walkers = [...this.client.others.values()];
    if (this.client.me) walkers.push(this.client.me);
    // Characters keep their own size and are centred on the tile.
    const inset = Math.round((ts - FRAME_SIZE) / 2);
    return walkers
      .map((walker) => {
        const [x, y, t] = this.walkerPixel(walker, now);
        const moving =
          t < 1 && (walker.fromX !== walker.x || walker.fromY !== walker.y);
        // Each step puts one foot forward, then brings the legs back together.
        let frame: Frame = "stand";
        if (moving && t >= 0.5) frame = "between";
        else if (moving) frame = walker.steps % 2 === 0 ? "stepA" : "stepB";
        return { walker, frame, sx: ox + x + inset, sy: oy + y + inset };
      })
      .sort((a, b) => a.sy - b.sy);
  }
}
