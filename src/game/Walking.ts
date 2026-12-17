import {
  canStep,
  type IsSolid,
  RUN_SPEED,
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
 * as close to walls as possible and slide along them.
 */
export class Walking {
  private readonly client: GameClient;
  private readonly isSolid: IsSolid;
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

  constructor(client: GameClient) {
    this.client = client;
    this.isSolid = (x, y) => !client.isWalkable(x, y);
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
    const to = { x: me.x + dx, y: me.y + dy };
    if (!canStep(me, to, this.client.tileSize, this.isSolid)) return;
    me.x = to.x;
    me.y = to.y;
  }
}
