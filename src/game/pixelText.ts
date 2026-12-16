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
  Ä: "#.#/.#./#.#/###/#.#",
  Ö: "#.#/.../###/#.#/###",
  Ü: "#.#/.../#.#/#.#/###",
  ",": "./././#/#",
  ":": "./#/./#/.",
  ";": "./#/./#/#",
  "'": "#/#/././.",
  '"': "#.#/#.#/.../.../...",
  "/": "..#/..#/.#./#../#..",
  "(": ".#/#./#./#./.#",
  ")": "#./.#/.#/.#/#.",
  "+": ".../.#./###/.#./...",
  "=": ".../###/.../###/...",
  "%": "#.#/..#/.#./#../#.#",
  "*": ".../#.#/.#./#.#/...",
  "<": "..#/.#./#../.#./..#",
  ">": "#../.#./..#/.#./#..",
  "&": ".#./#.#/.#./#.#/.##",
  "#": "#.#/###/#.#/###/#.#",
  "€": ".##/#../##./#../.##",
  "…": "...../...../...../...../#.#.#",
};

/** Typographic characters that keyboards insert, and what stands in for them. */
const ALIASES: Record<string, string> = {
  "’": "'",
  "‘": "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "–": "-",
  "—": "-",
};

export const TEXT_HEIGHT = 5;

function glyphsOf(text: string): string[][] {
  return [...text.normalize("NFC").toUpperCase()].map((char) => {
    // Accented letters without a glyph fall back to their base letter.
    const base = char.normalize("NFD").replace(/\p{M}/gu, "");
    const glyph = GLYPHS[ALIASES[char] ?? char] ?? GLYPHS[base] ?? GLYPHS["?"];
    return glyph.split("/");
  });
}

export function textWidth(text: string): number {
  const widths = glyphsOf(text).map((rows) => rows[0].length);
  return Math.max(
    0,
    widths.reduce((sum, width) => sum + width + 1, -1),
  );
}

/** Draws text in the current fill style, with its top left corner at x, y. */
export function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
) {
  for (const rows of glyphsOf(text)) {
    rows.forEach((row, dy) =>
      [...row].forEach((dot, dx) => {
        if (dot === "#") ctx.fillRect(x + dx, y + dy, 1, 1);
      }),
    );
    x += rows[0].length + 1;
  }
}

/** Breaks text into lines of at most `maxWidth` pixels, also inside long words. */
export function wrapText(text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      const extended = line ? `${line} ${word}` : word;
      if (textWidth(extended) <= maxWidth) {
        line = extended;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const char of word) {
        if (textWidth(line + char) > maxWidth) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
}

const labels = new Map<string, HTMLCanvasElement>();

/** White text with a one-pixel black outline, rendered once per string. */
function labelCanvas(text: string): HTMLCanvasElement {
  const cached = labels.get(text);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  canvas.width = textWidth(text) + 2;
  canvas.height = TEXT_HEIGHT + 2;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  for (let dy = 0; dy <= 2; dy++) {
    for (let dx = 0; dx <= 2; dx++) drawText(ctx, text, dx, dy);
  }
  ctx.fillStyle = "#fff";
  drawText(ctx, text, 1, 1);
  labels.set(text, canvas);
  return canvas;
}

/** Draws outlined text centred on `cx`, with the bottom of its outline at `bottom`. */
export function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  bottom: number,
) {
  const canvas = labelCanvas(text);
  ctx.drawImage(
    canvas,
    Math.round(cx - canvas.width / 2),
    Math.round(bottom - canvas.height),
  );
}
