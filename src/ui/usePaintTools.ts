import { useEffect, useState } from "react";

import { darkenColor, eraseColor, lightenColor } from "../game/paint.ts";
import { hexToRgb, type Rgba, rgbToHex, TRANSPARENT } from "../game/pixels.ts";

const COLOR_KEY = "pixelworld.color";
const RECENT_KEY = "pixelworld.recentColors";
const STRENGTHS_KEY = "pixelworld.strengths";

export type Tool =
  "pencil" | "eraser" | "fill" | "darken" | "lighten" | "picker";

/** The keys are next to each other for tools that belong together. */
export const TOOLS: { id: Tool; key: string }[] = [
  { id: "pencil", key: "B" },
  { id: "eraser", key: "E" },
  { id: "fill", key: "G" },
  { id: "darken", key: "K" },
  { id: "lighten", key: "L" },
  { id: "picker", key: "I" },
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

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * What is painted: a picture without holes, one that can be (partly)
 * transparent, or a mask, where pixels are only on or off.
 */
export type PaintMode = "opaque" | "transparent" | "mask";

const MODE_TOOLS: Record<PaintMode, Tool[]> = {
  opaque: ["pencil", "fill", "darken", "lighten", "picker"],
  transparent: ["pencil", "eraser", "fill", "picker"],
  mask: ["pencil", "fill"],
};

/** The chosen tool and color. A mask is painted in `maskColor` or cleared. */
export function usePaintTools(mode: PaintMode, maskColor: Rgba) {
  const [chosenTool, setTool] = useState<Tool>("pencil");
  const [color, setColor] = useState(() => readJson(COLOR_KEY, "#6abe30"));
  const [recent, setRecent] = useState<string[]>(() =>
    readJson(RECENT_KEY, []),
  );
  const [strengths, setStrengths] = useState(() => ({
    ...DEFAULT_STRENGTHS,
    ...readJson(STRENGTHS_KEY, {}),
  }));
  const [maskOn, setMaskOn] = useState(true);

  useEffect(() => {
    localStorage.setItem(COLOR_KEY, JSON.stringify(color));
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    localStorage.setItem(STRENGTHS_KEY, JSON.stringify(strengths));
  }, [color, recent, strengths]);

  const tools = TOOLS.filter(({ id }) => MODE_TOOLS[mode].includes(id));
  const tool = tools.some(({ id }) => id === chosenTool)
    ? chosenTool
    : "pencil";
  const strengthTool = isStrengthTool(tool) ? tool : null;
  const strength = strengthTool && strengths[strengthTool];
  let paint: Rgba = [...hexToRgb(color), 255];
  if (mode === "mask") paint = maskOn ? maskColor : TRANSPARENT;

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
    maskOn,
    setMaskOn,
    /** What filling puts on a pixel. */
    paint,
    /** What a stroke of the current tool makes of a pixel. */
    change(old: Rgba): Rgba {
      if (!strengthTool) return paint;
      return STRENGTH_TOOLS[strengthTool](old, strengths[strengthTool] / 100);
    },
    chooseColor(hex: string) {
      setColor(hex);
      if (tool === "picker") setTool("pencil");
    },
    /** Takes over a color from the canvas. */
    pickColor(picked: Rgba) {
      setColor(rgbToHex(picked));
      if (strengthTool) setTool("pencil");
    },
    rememberColor() {
      if (mode === "mask" || strengthTool) return;
      setRecent((list) =>
        [color, ...list.filter((c) => c !== color)].slice(0, 8),
      );
    },
  };
}

export type PaintTools = ReturnType<typeof usePaintTools>;
