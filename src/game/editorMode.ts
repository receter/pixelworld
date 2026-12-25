import type { EditLayer, Tile } from "./GameClient.ts";

/** Simple is for painting tiles without knowing about layers. */
export type EditorMode = "simple" | "advanced";

const MODE_KEY = "pixelworld.editorMode";

export const readEditorMode = (): EditorMode =>
  localStorage.getItem(MODE_KEY) === "advanced" ? "advanced" : "simple";

export const saveEditorMode = (mode: EditorMode) =>
  localStorage.setItem(MODE_KEY, mode);

/** What is painted in a cell while `layer` is chosen, see UiState.layer. */
export function paintedLayer(
  tile: Tile | undefined,
  origin: boolean,
  layer: EditLayer,
  mode: EditorMode,
): EditLayer {
  // An empty cell starts with the ground, and the origin has no solid area.
  if (!tile || (origin && layer === "hitbox")) return "bottom";
  // Simple only shows the layer above where there is one.
  if (mode === "simple" && !(layer === "top" && tile.top)) return "bottom";
  return layer;
}
