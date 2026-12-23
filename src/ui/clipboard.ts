import type { Picture, Point } from "../game/paint.ts";
import { decodePixels, encodePixels } from "../game/pixels.ts";
import { looksSame, pictureToCanvas, readImage } from "./pictures.ts";

// Copies go to the system clipboard as PNG, one pixel per pixel, so they can be
// pasted into another window, another app or a chat.

/**
 * The last copy and where it came from, in every window of this browser, so
 * pasting it puts it in the same place. It is also what is pasted when the
 * system clipboard refused it.
 */
const LAST_COPY_KEY = "pixelworld.lastCopy";

interface LastCopy {
  picture: Picture;
  at: Point;
  onClipboard: boolean;
}

function saveLastCopy({ picture, at, onClipboard }: LastCopy) {
  const { width, height } = picture;
  const pixels = encodePixels(picture.pixels);
  const value = { width, height, pixels, at, onClipboard };
  try {
    localStorage.setItem(LAST_COPY_KEY, JSON.stringify(value));
  } catch {
    // Too big to remember: it can still be pasted, just not in place.
  }
}

function readLastCopy(): LastCopy | null {
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_COPY_KEY) ?? "null");
    if (!saved) return null;
    const { width, height, at, onClipboard } = saved;
    const pixels = decodePixels(saved.pixels);
    return { picture: { pixels, width, height }, at, onClipboard };
  } catch {
    return null;
  }
}

/** Whether the system clipboard took it; if not, it can only be pasted here. */
export async function copyPicture(picture: Picture, at: Point) {
  saveLastCopy({ picture, at, onClipboard: false });
  // A promise, because Safari only allows writing during the key press.
  const png = new Promise<Blob>((resolve, reject) =>
    pictureToCanvas(picture).toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("No PNG"))),
      "image/png",
    ),
  );
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    saveLastCopy({ picture, at, onClipboard: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * The picture in a paste event, and where it was copied from if that was in
 * pixelworld. Null when there is no picture. Reads the event right away, as it
 * is only valid while it is handled.
 */
export async function pastedPicture(
  data: DataTransfer | null,
): Promise<{ picture: Picture; at: Point | null } | null> {
  const file = [...(data?.items ?? [])]
    .find(({ kind, type }) => kind === "file" && type.startsWith("image/"))
    ?.getAsFile();
  const last = readLastCopy();
  if (!file) {
    return last && !last.onClipboard ? last : null;
  }
  const picture = await readImage(file);
  // Our own copy, exactly as it was.
  if (last && looksSame(picture, last.picture)) return last;
  return { picture, at: null };
}

/** Text selected on the page, which Ctrl+C should copy instead. */
export function hasTextSelection() {
  const selection = window.getSelection();
  return !!selection && !selection.isCollapsed && selection.toString() !== "";
}
