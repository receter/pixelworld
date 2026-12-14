import { type Dir, DIR_DELTA } from "../../shared/protocol.ts";
import { isTyping } from "./dom.ts";
import {
  type Cell,
  type GameClient,
  type Walker,
  walkerPosition,
} from "./GameClient.ts";
import { type Frame, playerSprite } from "./sprites.ts";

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
 */
export class GameView {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly client: GameClient;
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
    this.ctx = canvas.getContext("2d", { alpha: false })!;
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

  /** Screen offset (device px) of world pixel 0,0. Rounded so pixels stay crisp. */
  private origin(): [number, number] {
    return [
      Math.round(this.canvas.width / 2 - this.camX * this.zoom),
      Math.round(this.canvas.height / 2 - this.camY * this.zoom),
    ];
  }

  private cellAt(clientX: number, clientY: number): Cell {
    const [ox, oy] = this.origin();
    const rect = this.canvas.getBoundingClientRect();
    const px = (clientX - rect.left) * this.dpr;
    const py = (clientY - rect.top) * this.dpr;
    const size = this.client.tileSize * this.zoom;
    return {
      x: Math.floor((px - ox) / size),
      y: Math.floor((py - oy) / size),
    };
  }

  private playerCenter(now: number): [number, number] {
    const me = this.client.me;
    if (!me) return [0, 0];
    const [x, y] = walkerPosition(me, now);
    const ts = this.client.tileSize;
    return [(x + 0.5) * ts, (y + 0.5) * ts];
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
      case "KeyE":
        this.client.toggleMode();
        break;
      case "Escape":
        // With the tile editor open, the editor handles Escape itself.
        if (!this.client.getSnapshot().selected) this.client.setMode("play");
        break;
      case "KeyF":
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen();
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
    const left = ox + cell.x * ts * this.zoom;
    const top = oy + cell.y * ts * this.zoom;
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

  // Drawing

  private render(now: number) {
    const { ctx, canvas, client, zoom } = this;
    const ui = client.getSnapshot();
    const edit = ui.mode === "edit";
    const ts = client.tileSize;
    const size = ts * zoom;
    const [ox, oy] = this.origin();

    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const x0 = Math.floor(-ox / size);
    const y0 = Math.floor(-oy / size);
    const x1 = Math.ceil((canvas.width - ox) / size);
    const y1 = Math.ceil((canvas.height - oy) / size);

    for (const tile of client.tiles.values()) {
      if (tile.x < x0 || tile.x > x1 || tile.y < y0 || tile.y > y1) continue;
      const sx = ox + tile.x * size;
      const sy = oy + tile.y * size;
      ctx.drawImage(tile.canvas, sx, sy, size, size);
      if (edit && !tile.walkable) this.drawBlocked(sx, sy, size);
    }

    if (edit) this.drawGrid(ox, oy, size, x0, y0, x1, y1);

    this.drawPlayers(now, ox, oy, size);

    if (edit) {
      if (ui.hovered && !this.pointer?.dragging) {
        this.drawCellOutline(
          ui.hovered,
          ox,
          oy,
          size,
          "rgba(255,255,255,0.9)",
          2,
        );
      }
      if (ui.selected) {
        const pulse = 0.65 + 0.35 * Math.sin(now / 180);
        this.drawCellOutline(
          ui.selected,
          ox,
          oy,
          size,
          `rgba(246,196,69,${pulse})`,
          3,
        );
      }
    }
  }

  private drawBlocked(sx: number, sy: number, size: number) {
    const { ctx } = this;
    const inset = Math.max(1, Math.round(this.dpr));
    ctx.fillStyle = "rgba(224, 60, 60, 0.18)";
    ctx.fillRect(sx, sy, size, size);
    ctx.strokeStyle = "rgba(240, 80, 80, 0.85)";
    ctx.lineWidth = inset;
    ctx.beginPath();
    // A small "×" in the corner marks tiles you can't walk on.
    const m = Math.round(size * 0.08);
    const s = Math.round(size * 0.18);
    ctx.moveTo(sx + m, sy + m);
    ctx.lineTo(sx + m + s, sy + m + s);
    ctx.moveTo(sx + m + s, sy + m);
    ctx.lineTo(sx + m, sy + m + s);
    ctx.stroke();
  }

  private drawGrid(
    ox: number,
    oy: number,
    size: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ) {
    const { ctx, canvas } = this;
    ctx.strokeStyle = "rgba(255,255,255,0.09)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = x0; x <= x1; x++) {
      const sx = ox + x * size + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, canvas.height);
    }
    for (let y = y0; y <= y1; y++) {
      const sy = oy + y * size + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(canvas.width, sy);
    }
    ctx.stroke();
  }

  private drawCellOutline(
    cell: Cell,
    ox: number,
    oy: number,
    size: number,
    color: string,
    width: number,
  ) {
    const { ctx } = this;
    const w = Math.max(1, Math.round(width * this.dpr));
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.strokeRect(
      ox + cell.x * size + w / 2,
      oy + cell.y * size + w / 2,
      size - w,
      size - w,
    );
  }

  private drawPlayers(now: number, ox: number, oy: number, size: number) {
    const { ctx, client } = this;
    const walkers = [...client.others.values()];
    if (client.me) walkers.push(client.me);

    const placed = walkers
      .map((walker) => {
        const [x, y, t] = walkerPosition(walker, now);
        return { walker, x, y, t };
      })
      .sort((a, b) => a.y - b.y);

    const unit = size / 16; // device px per sprite pixel
    for (const { walker, x, y, t } of placed) {
      const sx = Math.round(ox + x * size);
      const sy = Math.round(oy + y * size);
      const moving = walker.fromX !== walker.x || walker.fromY !== walker.y;
      // Legs swing during the first half of each step, alternating feet.
      let frame: Frame = "stand";
      if (moving && t < 0.5) frame = walker.steps % 2 === 0 ? "stepA" : "stepB";
      const bob = frame === "stand" ? 0 : Math.round(unit);

      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.beginPath();
      ctx.ellipse(
        sx + size / 2,
        sy + size - unit * 1.2,
        size * 0.3,
        unit * 1.6,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();

      ctx.drawImage(
        playerSprite(walker.hue, walker.dir, frame),
        sx,
        sy - bob,
        size,
        size,
      );

      if (walker !== client.me)
        this.drawName(walker.name, sx + size / 2, sy - unit);
    }
  }

  private drawName(name: string, cx: number, bottom: number) {
    const { ctx, dpr } = this;
    ctx.font = `bold ${Math.round(11 * dpr)}px ui-monospace, Menlo, Consolas, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.lineJoin = "round";
    ctx.lineWidth = 3 * dpr;
    ctx.strokeStyle = "rgba(0,0,0,0.85)";
    ctx.strokeText(name, cx, bottom);
    ctx.fillStyle = "#fff";
    ctx.fillText(name, cx, bottom);
  }
}
