// A tiny pixel font, so text inside the world is made of the same world pixels
// as tiles and characters. Capitals only, 5 pixels tall; each glyph is five
// rows separated by "/".

const GLYPHS: Record<string, string> = {
  A: ".#./#.#/###/#.#/#.#",
  B: "##./#.#/##./#.#/##.",
  C: ".##/#../#../#../.##",
  D: "##./#.#/#.#/#.#/##.",
  E: "###/#../##./#../###",
  F: "###/#../##./#../#..",
  G: ".##/#../#.#/#.#/.##",
  H: "#.#/#.#/###/#.#/#.#",
  I: "###/.#./.#./.#./###",
  J: "..#/..#/..#/#.#/.#.",
  K: "#.#/#.#/##./#.#/#.#",
  L: "#../#../#../#../###",
  M: "#...#/##.##/#.#.#/#...#/#...#",
  N: "#..#/##.#/#.##/#..#/#..#",
  O: ".#./#.#/#.#/#.#/.#.",
  P: "##./#.#/##./#../#..",
  Q: ".##./#..#/#..#/#.#./.#.#",
  R: "##./#.#/##./#.#/#.#",
  S: ".##/#../.#./..#/##.",
  T: "###/.#./.#./.#./.#.",
  U: "#.#/#.#/#.#/#.#/###",
  V: "#.#/#.#/#.#/#.#/.#.",
  W: "#...#/#...#/#.#.#/##.##/#...#",
  X: "#.#/#.#/.#./#.#/#.#",
  Y: "#.#/#.#/.#./.#./.#.",
  Z: "###/..#/.#./#../###",
  0: "###/#.#/#.#/#.#/###",
  1: ".#./##./.#./.#./###",
  2: "##./..#/.#./#../###",
  3: "##./..#/.#./..#/##.",
  4: "#.#/#.#/###/..#/..#",
  5: "###/#../##./..#/##.",
  6: ".##/#../###/#.#/###",
  7: "###/..#/.#./.#./.#.",
  8: "###/#.#/###/#.#/###",
  9: "###/#.#/###/..#/##.",
  " ": "../../../../..",
  "-": ".../.../###/.../...",
  _: ".../.../.../.../###",
  ".": "././././#",
  "!": "#/#/#/./#",
  "?": "##./..#/.#./.../.#.",
};

const HEIGHT = 5;
const cache = new Map<string, HTMLCanvasElement>();

/** White text with a one-pixel black outline, rendered once per string. */
function textCanvas(text: string): HTMLCanvasElement {
  const cached = cache.get(text);
  if (cached) return cached;

  // Letters with accents fall back to their base letter (ö becomes O).
  const plain = text.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();
  const glyphs = [...plain].map((c) => (GLYPHS[c] ?? GLYPHS["?"]).split("/"));
  const pixels: [number, number][] = [];
  let x = 1;
  for (const rows of glyphs) {
    rows.forEach((row, y) =>
      [...row].forEach((dot, dx) => {
        if (dot === "#") pixels.push([x + dx, y + 1]);
      }),
    );
    x += rows[0].length + 1;
  }

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, x);
  canvas.height = HEIGHT + 2;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  for (const [px, py] of pixels) ctx.fillRect(px - 1, py - 1, 3, 3);
  ctx.fillStyle = "#fff";
  for (const [px, py] of pixels) ctx.fillRect(px, py, 1, 1);
  cache.set(text, canvas);
  return canvas;
}

/** Draws text centred on `cx`, with the bottom of its outline at `bottom`. */
export function drawPixelText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  bottom: number,
) {
  const canvas = textCanvas(text);
  ctx.drawImage(
    canvas,
    Math.round(cx - canvas.width / 2),
    Math.round(bottom - canvas.height),
  );
}
