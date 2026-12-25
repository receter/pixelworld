import { useState } from "react";

import {
  type EditorMode,
  readEditorMode,
  saveEditorMode,
} from "../game/editorMode.ts";

const TIPS_KEY = "pixelworld.editorTips";

/** The mode of the tile editor, which stays until the player changes it. */
export function useEditorMode() {
  const [mode, setMode] = useState(readEditorMode);
  const change = (next: EditorMode) => {
    setMode(next);
    saveEditorMode(next);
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
