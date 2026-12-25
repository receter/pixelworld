import { useState } from "react";

/** Simple is for painting tiles without knowing about layers. */
export type EditorMode = "simple" | "advanced";

const MODE_KEY = "pixelworld.editorMode";
const TIPS_KEY = "pixelworld.editorTips";

/** The mode of the tile editor, which stays until the player changes it. */
export function useEditorMode() {
  const [mode, setMode] = useState<EditorMode>(() =>
    localStorage.getItem(MODE_KEY) === "advanced" ? "advanced" : "simple",
  );
  const change = (next: EditorMode) => {
    setMode(next);
    localStorage.setItem(MODE_KEY, next);
  };
  return [mode, change] as const;
}

/** Whether to show the first steps, until the player has seen them. */
export function useEditorTips() {
  const [shown, setShown] = useState(
    () => localStorage.getItem(TIPS_KEY) !== "seen",
  );
  const hide = () => {
    setShown(false);
    localStorage.setItem(TIPS_KEY, "seen");
  };
  return [shown, hide] as const;
}
