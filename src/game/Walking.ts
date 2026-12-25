import {
  canStep,
  DIAGONAL,
  HITBOX,
  type Position,
  RUN_SPEED,
  type SolidAt,
  WALK_SPEED,
} from "../../shared/movement.ts";
import { type Dir, DIR_DELTA } from "../../shared/protocol.ts";
import type { GameClient, Walker } from "./GameClient.ts";

/** Two keys are never released at the same time, so looking diagonally stays this long. */
const KEEP_DIAGONAL_MS = 80;
/** While walking, the server hears about the position this often. */
const SYNC_MS = 50;
/**
 * Where the parts of a pixel start when walking starts or turns: away from
 * whole numbers, so frames that are a little early or late still move the same
 * number of pixels.
 */
const START_REST = 0.25;
/**
 * How far walking straight into an edge slides sideways around it: half the
 * hitbox, so the side the middle of the hitbox is on decides.
 */
const NUDGE_ACROSS_X = HITBOX.width / 2; // walking up or down
const NUDGE_ACROSS_Y = HITBOX.height / 2; // walking left or right
/**
 * An opening further than one pixel to the side only counts if the way ahead
 * stays free this far, so the notches of a drawn hitbox don't pull sideways.
 */
const NUDGE_DEPTH = 4;
/** After this many free pixels ahead, the side last slid to is forgotten. */
const FORGET_SIDE_AFTER = 8;

const isDiagonal = (dir: Dir) =>
  DIR_DELTA[dir].dx !== 0 && DIR_DELTA[dir].dy !== 0;

const isPartOf = (dir: Dir, diagonal: Dir) =>
  DIR_DELTA[dir].dx === DIR_DELTA[diagonal].dx ||
  DIR_DELTA[dir].dy === DIR_DELTA[diagonal].dy;

/**
 * Moves the local player, pixel by pixel and each axis on its own, so they get
 * as close to walls as possible and slide along them. Walking straight at an
 * edge that the middle of the hitbox is already past slides around it, as does
 * walking at something round or slanted.
 */
export class Walking {
  private readonly client: GameClient;
  private readonly solidAt: SolidAt;
  /** The direction of the keys, which can differ from where the player looks. */
  private dir: Dir | undefined;
  private diagonalAt = 0;
  private syncedAt = 0;
  /** The part of a pixel that is left over from the last frame, on each axis. */
  private rest = 0;
  /** Which way the player last slid around something, -1 or 1. */
  private evading = 0;
  /** Which way they went sideways since the server last heard of them. */
  private sideSinceSync = 0;
  private freeAhead = 0;
  /** Since when the keys are held without getting anywhere, 0 if they do. */
  private pushingSince = 0;

  constructor(client: GameClient) {
    this.client = client;
    this.solidAt = (x, y) => client.solidAt(x, y);
  }

  /** How long the player has been walking into something without moving, in ms. */
  pushingFor(now: number): number {
    return this.pushingSince ? now - this.pushingSince : 0;
  }

  update(
    me: Walker,
    dir: Dir | undefined,
    running: boolean,
    now: number,
    dt: number,
  ) {
    if (dir !== this.dir) {
      // The server only accepts moves in one direction at a time.
      this.sync(now);
      this.rest = START_REST;
      this.evading = 0;
      this.pushingSince = 0;
      this.dir = dir;
    }
    if (!dir) return;

    if (isDiagonal(dir)) this.diagonalAt = now;
    const letGo =
      isDiagonal(me.dir) &&
      isPartOf(dir, me.dir) &&
      now - this.diagonalAt < KEEP_DIAGONAL_MS;
    if (!letGo) me.dir = dir;

    this.walk(me, dir, (running ? RUN_SPEED : WALK_SPEED) * dt, now);
    if (now - this.syncedAt >= SYNC_MS) this.sync(now);
  }

  stop(now: number) {
    this.dir = undefined;
    this.pushingSince = 0;
    this.sync(now);
  }

  private sync(now: number) {
    this.client.syncPlayer();
    this.syncedAt = now;
    this.sideSinceSync = 0;
  }

  /**
   * Both axes of a diagonal move the same number of pixels in each frame, so it
   * is an even line and not a staircase that changes from frame to frame.
   */
  private walk(me: Walker, dir: Dir, distance: number, now: number) {
    const { dx, dy } = DIR_DELTA[dir];
    this.rest += isDiagonal(dir) ? distance * DIAGONAL : distance;
    const steps = Math.floor(this.rest);
    if (steps === 0) return; // part of a pixel: neither moving nor stuck
    this.rest -= steps;
    const { x, y } = me;
    for (let i = 0; i < steps; i++) {
      if (dx) this.step(me, dx, 0);
      if (dy) this.step(me, 0, dy);
    }
    if (me.x !== x || me.y !== y) {
      this.pushingSince = 0;
      this.client.updateCell();
    } else if (!this.pushingSince) {
      this.pushingSince = now;
    }
  }

  private step(me: Walker, dx: number, dy: number) {
    const ahead = { x: me.x + dx, y: me.y + dy };
    if (this.canStep(me, ahead)) {
      me.x = ahead.x;
      me.y = ahead.y;
      if (++this.freeAhead >= FORGET_SIDE_AFTER) this.evading = 0;
      return;
    }
    this.freeAhead = 0;
    if (this.dir && !isDiagonal(this.dir)) this.nudge(me, dx, dy);
  }

  /**
   * Walking straight into an edge: one pixel toward the nearest way past it,
   * the same way as last time while that still leads past. Against a flat wall
   * nothing moves.
   */
  private nudge(me: Walker, dx: number, dy: number) {
    const range = dx !== 0 ? NUDGE_ACROSS_Y : NUDGE_ACROSS_X;
    let side = 0;
    let shift = Infinity;
    if (this.evading) {
      const k = this.opening(me, dx, dy, this.evading, range);
      if (k) [side, shift] = [this.evading, k];
    }
    if (!side) {
      for (const s of [1, -1]) {
        const k = this.opening(me, dx, dy, s, Math.min(range, shift - 1));
        if (k) [side, shift] = [s, k];
      }
    }
    if (!side) return;
    // Going sideways the other way is a change of direction for the server.
    if (this.sideSinceSync === -side) this.sync(performance.now());
    this.sideSinceSync = side;
    this.evading = side;
    me.x += dy * side;
    me.y += dx * side;
    // Right next to the opening: around it in one go, which also follows slopes.
    if (shift === 1) {
      me.x += dx;
      me.y += dy;
    }
  }

  /** How many pixels to this side the way ahead is free, 0 if not within range. */
  private opening(
    me: Position,
    dx: number,
    dy: number,
    side: number,
    range: number,
  ): number {
    let from: Position = me;
    for (let k = 1; k <= range; k++) {
      const beside = { x: from.x + dy * side, y: from.y + dx * side };
      if (!this.canStep(from, beside)) return 0;
      if (this.isFreeAhead(beside, dx, dy, k === 1 ? 1 : NUDGE_DEPTH)) return k;
      from = beside;
    }
    return 0;
  }

  private isFreeAhead(from: Position, dx: number, dy: number, depth: number) {
    for (let i = 0; i < depth; i++) {
      const to = { x: from.x + dx, y: from.y + dy };
      if (!this.canStep(from, to)) return false;
      from = to;
    }
    return true;
  }

  private canStep(from: Position, to: Position) {
    return canStep(from, to, this.client.tileSize, this.solidAt);
  }
}
