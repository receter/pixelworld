/** Simple is for painting tiles without knowing about layers. */
export type EditorMode = "simple" | "advanced";

const MODE_KEY = "pixelworld.editorMode";

export const readEditorMode = (): EditorMode =>
  localStorage.getItem(MODE_KEY) === "advanced" ? "advanced" : "simple";

export const saveEditorMode = (mode: EditorMode) =>
  localStorage.setItem(MODE_KEY, mode);
