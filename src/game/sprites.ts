import type { Dir } from "../../shared/protocol.ts";

// A small original walker, 16×16 sprite pixels, drawn at 2× on a 32px tile.
// o outline · h hair · s skin · e eye · c shirt · d shirt shade · p pants · b boots

const HEAD_FRONT = [
  ".....oooooo.....",
  "....ohhhhhho....",
  "...ohhhhhhhho...",
  "...ohhhhhhhho...",
  "...ohssssssho...",
  "...osesssseso...",
  "...osssssssso...",
  "....osssssso....",
];

const HEAD_BACK = [
  ".....oooooo.....",
  "....ohhhhhho....",
  "...ohhhhhhhho...",
  "...ohhhhhhhho...",
  "...ohhhhhhhho...",
  "...ohhhhhhhho...",
  "...ohhhhhhhho...",
  "....osssssso....",
];

// Facing left; facing right is the mirror image.
const HEAD_SIDE = [
  ".....oooooo.....",
  "....ohhhhhho....",
  "...ohhhhhhhho...",
  "...ohhhhhhhho...",
  "...osssshhhho...",
  "...osesshhhho...",
  "...ossssshhho...",
  "....osssssso....",
];

const BODY_FRONT = [
  "..odccccccccdo..",
  ".osdccccccccdso.",
  ".osdccccccccdso.",
  "..oppppppppppo..",
];

const BODY_SIDE = [
  "...occcccccco...",
  "...occcdcccco...",
  "...occsdcccco...",
  "...oppppppppo...",
];

const LEGS_FRONT = {
  stand: [
    "..oppppooppppo..",
    "..oppppooppppo..",
    "..obbbboobbbbo..",
    "...oooo..oooo...",
  ],
  stepA: [
    "..oppppooppppo..",
    "..obbbbooppppo..",
    "...oooo.obbbbo..",
    ".........oooo...",
  ],
  stepB: [
    "..oppppooppppo..",
    "..oppppoobbbbo..",
    "..obbbbo.oooo...",
    "...oooo.........",
  ],
};

const LEGS_SIDE = {
  stand: [
    "....oppppppo....",
    "....oppppppo....",
    "...obbbbbbbo....",
    "...ooooooooo....",
  ],
  stride: [
    "...opppoopppo...",
    "..opppo..opppo..",
    ".obbbbo..obbbo..",
    ".oooooo..ooooo..",
  ],
};

export type Frame = "stand" | "stepA" | "stepB";

function rows(dir: Dir, frame: Frame): string[] {
  if (dir === "left" || dir === "right") {
    const legs = frame === "stand" ? LEGS_SIDE.stand : LEGS_SIDE.stride;
    const sprite = [...HEAD_SIDE, ...BODY_SIDE, ...legs];
    return dir === "right"
      ? sprite.map((row) => [...row].reverse().join(""))
      : sprite;
  }
  const head = dir === "up" ? HEAD_BACK : HEAD_FRONT;
  return [...head, ...BODY_FRONT, ...LEGS_FRONT[frame]];
}

const SIZE = 16;
const cache = new Map<string, HTMLCanvasElement>();

/** Returns a cached 16×16 canvas for a player with the given shirt hue. */
export function playerSprite(hue: number, dir: Dir, frame: Frame) {
  const key = `${hue}|${dir}|${frame}`;
  let canvas = cache.get(key);
  if (canvas) return canvas;

  const colors: Record<string, string> = {
    o: "#1c1b29",
    h: "#5a3a22",
    s: "#f2c79a",
    e: "#1c1b29",
    c: `hsl(${hue} 62% 52%)`,
    d: `hsl(${hue} 62% 38%)`,
    p: "#34406b",
    b: "#2a2526",
  };

  canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d")!;
  rows(dir, frame).forEach((row, y) => {
    for (let x = 0; x < SIZE; x++) {
      const color = colors[row[x]];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 1, 1);
    }
  });
  cache.set(key, canvas);
  return canvas;
}

/** A stable shirt hue per player name. */
export function playerHue(name: string): number {
  let hash = 0;
  for (const char of name.toLowerCase()) {
    hash = (hash * 31 + char.charCodeAt(0)) | 0;
  }
  return Math.abs(hash) % 360;
}

/** For tests: every sprite row must be exactly 16 pixels wide. */
export function spriteRowsAreValid(): boolean {
  const dirs: Dir[] = ["up", "down", "left", "right"];
  const frames: Frame[] = ["stand", "stepA", "stepB"];
  return dirs.every((dir) =>
    frames.every((frame) => {
      const sprite = rows(dir, frame);
      return sprite.length === SIZE && sprite.every((r) => r.length === SIZE);
    }),
  );
}
