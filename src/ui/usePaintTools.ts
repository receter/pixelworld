import { useEffect, useState } from "react";

import { hexToRgb, type Rgba, rgbToHex, TRANSPARENT } from "../game/pixels.ts";

const COLOR_KEY = "pixelworld.color";
const OPACITY_KEY = "pixelworld.opacity";
const RECENT_KEY = "pixelworld.recentColors";

export type Tool = "pencil" | "eraser" | "fill" | "picker";

export const TOOLS: { id: Tool; key: string }[] = [
  { id: "pencil", key: "B" },
  { id: "eraser", key: "E" },
  { id: "fill", key: "G" },
  { id: "picker", key: "I" },
];

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * The chosen tool and color. Without `transparency` everything painted is
 * opaque, and there is no eraser.
 */
export function usePaintTools(transparency: boolean) {
  const [chosenTool, setTool] = useState<Tool>("pencil");
  const [color, setColor] = useState(() => readJson(COLOR_KEY, "#6abe30"));
  const [recent, setRecent] = useState<string[]>(() =>
    readJson(RECENT_KEY, []),
  );
  /** In percent. */
  const [opacity, setOpacity] = useState(() => readJson(OPACITY_KEY, 100));

  useEffect(() => {
    localStorage.setItem(COLOR_KEY, JSON.stringify(color));
    localStorage.setItem(OPACITY_KEY, JSON.stringify(opacity));
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
  }, [color, opacity, recent]);

  const tools = TOOLS.filter(({ id }) => transparency || id !== "eraser");
  const tool = tools.some(({ id }) => id === chosenTool)
    ? chosenTool
    : "pencil";
  const alpha = transparency ? Math.round((opacity / 100) * 255) : 255;
  const paint: Rgba =
    tool === "eraser" ? TRANSPARENT : [...hexToRgb(color), alpha];

  return {
    transparency,
    tools,
    tool,
    setTool,
    color,
    opacity,
    setOpacity,
    recent,
    /** What the current tool puts on a pixel. */
    paint,
    chooseColor(hex: string) {
      setColor(hex);
      if (tool === "picker" || tool === "eraser") setTool("pencil");
    },
    /** Takes over a color from the canvas. */
    pickColor(picked: Rgba) {
      setColor(rgbToHex(picked));
      if (transparency) setOpacity(Math.round((picked[3] / 255) * 100));
    },
    rememberColor() {
      if (tool === "eraser") return;
      setRecent((list) =>
        [color, ...list.filter((c) => c !== color)].slice(0, 8),
      );
    },
  };
}

export type PaintTools = ReturnType<typeof usePaintTools>;
