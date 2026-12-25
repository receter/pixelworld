/**
 * Little puffs of dust kicked up at a character's feet when they start walking
 * or turn back. Drawn on the ground, under the characters, in world pixels at
 * whole positions: a speck that grows into a small cloud and fades away.
 */

const MAX_PUFFS = 48;
const LIFE_MS = 300;
/** When a puff changes its shape, in ms of its life. */
const STAGE_MS = [70, 180];
const SHADES = [
  "rgba(236,226,206,0.8)",
  "rgba(236,226,206,0.6)",
  "rgba(236,226,206,0.4)",
];

interface Puff {
  x: number;
  y: number;
  /** World pixels per second at the start; they slow down to a stop. */
  vx: number;
  vy: number;
  born: number;
}

export class Dust {
  /** A fixed pool; the first `count` are alive. */
  private readonly puffs: Puff[] = Array.from({ length: MAX_PUFFS }, () => ({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    born: 0,
  }));
  private count = 0;

  clear() {
    this.count = 0;
  }

  /**
   * Dust behind feet at x, y (the player's position) that move along sx, sy
   * (each -1, 0 or 1). Turning back kicks up a little more than starting.
   */
  kick(
    x: number,
    y: number,
    sx: number,
    sy: number,
    turn: boolean,
    now: number,
  ) {
    // Behind the feet, but never further up: the body would cover it there.
    const bx = -sx;
    const by = sy > 0 ? 0 : -sy;
    const amount = turn ? 3 : 2;
    const speed = turn ? 24 : 18;
    for (let i = 0; i < amount; i++) {
      if (this.count === MAX_PUFFS) return;
      // -1, 1 or -1, 0, 1: the puffs spread across the way they go.
      const side = turn ? i - 1 : i * 2 - 1;
      const p = this.puffs[this.count++];
      if (bx === 0 && by === 0) {
        // Walking down: beside the feet, drifting outward.
        p.x = x + side * 6;
        p.y = y + 1;
        p.vx = side * 14;
        p.vy = -6;
      } else {
        const back = turn ? 5 : 6;
        // Across the way back, as a whole step.
        const ax = -by;
        const ay = bx;
        p.x = x + bx * back + ax * side * 2;
        p.y = y + 1 + by * back + ay * side * 2;
        p.vx = bx * speed + ax * side * 8;
        p.vy = by * speed + ay * side * 8 - 8; // always rises a little
      }
      // Not all at the same stage.
      p.born = now - i * 25;
    }
  }

  draw(ctx: CanvasRenderingContext2D, ox: number, oy: number, now: number) {
    let i = 0;
    while (i < this.count) {
      const p = this.puffs[i];
      const age = now - p.born;
      if (age >= LIFE_MS) {
        this.count--;
        this.puffs[i] = this.puffs[this.count];
        this.puffs[this.count] = p;
        continue;
      }
      // Seconds, slowing down until the end of its life.
      const t = (Math.max(0, age) / 1000) * (1 - age / (2 * LIFE_MS));
      const cx = ox + Math.round(p.x + p.vx * t);
      const cy = oy + Math.round(p.y + p.vy * t);
      if (age < STAGE_MS[0]) {
        ctx.fillStyle = SHADES[0];
        ctx.fillRect(cx, cy - 1, 2, 2);
      } else if (age < STAGE_MS[1]) {
        // A cloud with rounded corners; rows that don't overlap, so it is even.
        ctx.fillStyle = SHADES[1];
        ctx.fillRect(cx, cy - 1, 2, 1);
        ctx.fillRect(cx - 1, cy, 4, 1);
        ctx.fillRect(cx, cy + 1, 2, 1);
      } else {
        ctx.fillStyle = SHADES[2];
        ctx.fillRect(cx, cy, 2, 1);
      }
      i++;
    }
  }
}
