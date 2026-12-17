import {
  canStep,
  type Position,
  RUN_SPEED,
  type SolidAt,
  WALK_SPEED,
} from "../../shared/movement.ts";
import { type Dir, DIR_DELTA } from "../../shared/protocol.ts";
import type { GameClient, Walker } from "./GameClient.ts";

/** Tapping a new direction turns in place; holding it this long starts walking. */
const TURN_MS = 90;
/** Changing keys while walking isn't a new start, even with a short gap. */
const STOP_GRACE_MS = 100;
/** Two keys are never released at the same time, so looking diagonally stays this long. */
const KEEP_DIAGONAL_MS = 80;
/** While walking, the server hears about the position this often. */
const SYNC_MS = 50;

const isDiagonal = (dir: Dir) =>
  DIR_DELTA[dir].dx !== 0 && DIR_DELTA[dir].dy !== 0;

const isPartOf = (dir: Dir, diagonal: Dir) =>
  DIR_DELTA[dir].dx === DIR_DELTA[diagonal].dx ||
  DIR_DELTA[dir].dy === DIR_DELTA[diagonal].dy;

/**
 * Moves the local player, pixel by pixel and each axis on its own, so they get
 * as close to walls as possible and slide along them. Walking straight at
 * something round or slanted leads around it.
 */
export class Walking {
  private readonly client: GameClient;
  private readonly solidAt: SolidAt;
  /** The direction of the keys, which can differ from where the player looks. */
  private dir: Dir | undefined;
  /** When walking starts, after turning in place. */
  private startAt = 0;
  private movedAt = 0;
  private diagonalAt = 0;
  private syncedAt = 0;
  /** The parts of a pixel that are left over from the last frame. */
  private restX = 0;
  private restY = 0;
  /** Which way the player last went around something, -1 or 1. */
  private evading = 0;

  constructor(client: GameClient) {
    this.client = client;
    this.solidAt = (x, y) => client.solidAt(x, y);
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
      this.restX = 0;
      this.restY = 0;
      this.evading = 0;
      if (dir && !this.dir) {
        const turning =
          dir !== me.dir && now - this.movedAt > STOP_GRACE_MS ? TURN_MS : 0;
        this.startAt = now + turning;
      }
      this.dir = dir;
    }
    if (!dir) return;

    if (isDiagonal(dir)) this.diagonalAt = now;
    const letGo =
      isDiagonal(me.dir) &&
      isPartOf(dir, me.dir) &&
      now - this.diagonalAt < KEEP_DIAGONAL_MS;
    if (!letGo) me.dir = dir;

    if (now >= this.startAt) {
      this.walk(me, dir, (running ? RUN_SPEED : WALK_SPEED) * dt, now);
    }
    if (now - this.syncedAt >= SYNC_MS) this.sync(now);
  }

  stop(now: number) {
    this.dir = undefined;
    this.sync(now);
  }

  private sync(now: number) {
    this.client.syncPlayer();
    this.syncedAt = now;
  }

  private walk(me: Walker, dir: Dir, distance: number, now: number) {
    const { dx, dy } = DIR_DELTA[dir];
    const perAxis = isDiagonal(dir) ? distance * Math.SQRT1_2 : distance;
    this.restX += Math.abs(dx) * perAxis;
    this.restY += Math.abs(dy) * perAxis;
    const { x, y } = me;
    while (this.restX >= 1 || this.restY >= 1) {
      if (this.restX >= 1) {
        this.restX--;
        this.step(me, dx, 0);
      }
      if (this.restY >= 1) {
        this.restY--;
        this.step(me, 0, dy);
      }
    }
    if (me.x !== x || me.y !== y) {
      this.movedAt = now;
      this.client.updateCell();
    }
  }

  private step(me: Walker, dx: number, dy: number) {
    const ahead = { x: me.x + dx, y: me.y + dy };
    if (this.canStep(me, ahead)) {
      me.x = ahead.x;
      me.y = ahead.y;
    } else if (this.dir && !isDiagonal(this.dir)) {
      this.evade(me, dx, dy);
    }
  }

  /** Goes one pixel to the side if the way ahead is free from there. */
  private evade(me: Walker, dx: number, dy: number) {
    for (const side of [this.evading || 1, -(this.evading || 1)]) {
      const beside = { x: me.x + dy * side, y: me.y + dx * side };
      const ahead = { x: beside.x + dx, y: beside.y + dy };
      if (!this.canStep(me, beside) || !this.canStep(beside, ahead)) continue;
      // Going back to the other side is a change of direction for the server.
      if (this.evading === -side) this.client.syncPlayer();
      this.evading = side;
      me.x = ahead.x;
      me.y = ahead.y;
      return;
    }
  }

  private canStep(from: Position, to: Position) {
    return canStep(from, to, this.client.tileSize, this.solidAt);
  }
}
