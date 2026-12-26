import { useEffect, useState } from "react";

import {
  type BrushShape,
  darkenColor,
  eraseColor,
  lightenColor,
} from "../game/paint.ts";
import { hexToRgb, type Rgba, rgbToHex, TRANSPARENT } from "../game/pixels.ts";

const COLOR_KEY = "pixelworld.color";
const RECENT_KEY = "pixelworld.recentColors";
const STRENGTHS_KEY = "pixelworld.strengths";
const BRUSHES_KEY = "pixelworld.brushes";

export type Tool =
  "pencil" | "eraser" | "fill" | "darken" | "lighten" | "picker" | "select";

/** The keys are next to each other for tools that belong together. */
export const TOOLS: { id: Tool; key: string }[] = [
  { id: "pencil", key: "B" },
  { id: "eraser", key: "E" },
  { id: "fill", key: "G" },
  { id: "darken", key: "K" },
  { id: "lighten", key: "L" },
  { id: "picker", key: "I" },
  { id: "select", key: "M" },
];

/** Tools that change the color that is there. They have a strength instead. */
const STRENGTH_TOOLS = {
  eraser: eraseColor,
  darken: darkenColor,
  lighten: lightenColor,
};
export type StrengthTool = keyof typeof STRENGTH_TOOLS;

/** In percent. */
const DEFAULT_STRENGTHS: Record<StrengthTool, number> = {
  eraser: 100,
  darken: 15,
  lighten: 15,
};

const isStrengthTool = (tool: Tool): tool is StrengthTool =>
  tool in STRENGTH_TOOLS;

/** Tools that paint with a brush of a chosen size and shape. */
const BRUSH_TOOLS = ["pencil", "eraser", "darken", "lighten"] as const;
export type BrushTool = (typeof BRUSH_TOOLS)[number];

export const BRUSH_SHAPES: BrushShape[] = ["round", "square"];
/** In pixels. */
export const MAX_BRUSH = 16;

export interface Brush {
  size: number;
  shape: BrushShape;
}
const DEFAULT_BRUSH: Brush = { size: 1, shape: "round" };

/** The simple editor has few tools, three sizes, and no shapes or strengths. */
const SIMPLE_TOOLS: Tool[] = ["pencil", "eraser", "fill", "picker"];
export const SIMPLE_SIZES = [1, 2, 4] as const;

const isBrushTool = (tool: Tool): tool is BrushTool =>
  (BRUSH_TOOLS as readonly Tool[]).includes(tool);

/** Each tool has its own brush. Anything saved that isn't one is left out. */
function readBrushes(): Record<BrushTool, Brush> {
  const saved = readJson<Record<string, unknown>>(BRUSHES_KEY, {});
  const brushes = {} as Record<BrushTool, Brush>;
  for (const tool of BRUSH_TOOLS) {
    const brush = saved[tool];
    brushes[tool] =
      typeof brush === "object" && brush !== null
        ? { ...DEFAULT_BRUSH, ...brush }
        : DEFAULT_BRUSH;
  }
  return brushes;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * What is painted: a picture without holes, one that can be (partly)
 * transparent, or a mask, where pixels are only on or off. Only the eraser
 * makes pixels transparent, so a picture without holes has all tools but it.
 * On a mask, the pencil turns pixels on and the eraser turns them off.
 */
export type PaintMode = "opaque" | "transparent" | "mask";

const MODE_TOOLS: Record<PaintMode, Tool[]> = {
  opaque: ["pencil", "fill", "darken", "lighten", "picker", "select"],
  transparent: [
    "pencil",
    "eraser",
    "fill",
    "darken",
    "lighten",
    "picker",
    "select",
  ],
  mask: ["pencil", "eraser"],
};

/** The largest size of the simple editor that isn't larger than this one. */
const simpleSize = (size: number) =>
  SIMPLE_SIZES.findLast((simple) => simple <= size) ?? SIMPLE_SIZES[0];

/**
 * The chosen tool and color. A mask is painted in `maskColor`. With `simple`,
 * there are fewer tools and options, but the ones chosen for the others stay.
 */
export function usePaintTools(
  mode: PaintMode,
  maskColor: Rgba,
  simple = false,
) {
  const [chosenTool, setTool] = useState<Tool>("pencil");
  const [color, setColor] = useState(() => readJson(COLOR_KEY, "#6abe30"));
  const [recent, setRecent] = useState<string[]>(() =>
    readJson(RECENT_KEY, []),
  );
  const [strengths, setStrengths] = useState(() => ({
    ...DEFAULT_STRENGTHS,
    ...readJson(STRENGTHS_KEY, {}),
  }));
  const [brushes, setBrushes] = useState(readBrushes);

  useEffect(() => {
    localStorage.setItem(COLOR_KEY, JSON.stringify(color));
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    localStorage.setItem(STRENGTHS_KEY, JSON.stringify(strengths));
    localStorage.setItem(BRUSHES_KEY, JSON.stringify(brushes));
  }, [color, recent, strengths, brushes]);

  const tools = TOOLS.filter(
    ({ id }) =>
      MODE_TOOLS[mode].includes(id) && (!simple || SIMPLE_TOOLS.includes(id)),
  );
  const tool = tools.some(({ id }) => id === chosenTool)
    ? chosenTool
    : "pencil";
  // Mask pixels are on or off, so the eraser has no strength there.
  const strengthTool = mode !== "mask" && isStrengthTool(tool) ? tool : null;
  const strength = strengthTool && (simple ? 100 : strengths[strengthTool]);
  const brushTool = isBrushTool(tool) ? tool : null;
  const chosenBrush = brushTool ? brushes[brushTool] : DEFAULT_BRUSH;
  const brush: Brush = simple
    ? { size: simpleSize(chosenBrush.size), shape: "square" }
    : chosenBrush;
  const changeBrush = (changes: Partial<Brush>) => {
    if (!brushTool) return;
    setBrushes((all) => ({
      ...all,
      [brushTool]: { ...all[brushTool], ...changes },
    }));
  };
  let paint: Rgba = [...hexToRgb(color), 255];
  if (mode === "mask") paint = tool === "eraser" ? TRANSPARENT : maskColor;

  return {
    mode,
    tools,
    tool,
    setTool,
    color,
    recent,
    /** The current tool if it has a strength. */
    strengthTool,
    strength,
    setStrength(percent: number) {
      if (!strengthTool) return;
      setStrengths((all) => ({ ...all, [strengthTool]: percent }));
    },
    /** The current tool if it paints with a brush of a chosen size and shape. */
    brushTool,
    /** What a stroke changes; one pixel for tools without a brush. */
    brush,
    setBrushSize(size: number) {
      changeBrush({ size: Math.min(MAX_BRUSH, Math.max(1, size)) });
    },
    /** From the size it has then, for steps faster than React renders. */
    stepBrushSize(by: number) {
      if (!brushTool) return;
      setBrushes((all) => {
        const old = all[brushTool].size;
        const size = simple
          ? SIMPLE_SIZES.at(
              Math.min(
                SIMPLE_SIZES.length - 1,
                Math.max(0, SIMPLE_SIZES.indexOf(simpleSize(old)) + by),
              ),
            )!
          : Math.min(MAX_BRUSH, Math.max(1, old + by));
        return { ...all, [brushTool]: { ...all[brushTool], size } };
      });
    },
    setBrushShape(shape: BrushShape) {
      changeBrush({ shape });
    },
    /** What filling puts on a pixel. */
    paint,
    /** What a stroke of the current tool makes of a pixel. */
    change(old: Rgba): Rgba {
      if (!strengthTool || strength === null) return paint;
      return STRENGTH_TOOLS[strengthTool](old, strength / 100);
    },
    chooseColor(hex: string) {
      setColor(hex);
      if (tool === "picker" || tool === "select" || strengthTool) {
        setTool("pencil");
      }
    },
    /** Takes over a color from the canvas. */
    pickColor(picked: Rgba) {
      setColor(rgbToHex(picked));
      if (strengthTool) setTool("pencil");
    },
    /** Adds what is painted with to the recent colors: the chosen color, or `used`. */
    rememberColor(used?: Rgba) {
      if (mode === "mask" || strengthTool) return;
      const hex = used ? rgbToHex(used) : color;
      setRecent((list) => [hex, ...list.filter((c) => c !== hex)].slice(0, 8));
    },
  };
}

export type PaintTools = ReturnType<typeof usePaintTools>;
