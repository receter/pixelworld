import { useEffect, useEffectEvent, useState } from "react";

import { isTyping } from "../game/dom.ts";
import {
  type Allowed,
  clearRegion,
  clipRegion,
  cropPixels,
  isInside,
  pastePicture,
  type Picture,
  type Pixels,
  type Point,
  type Region,
} from "../game/paint.ts";
import { copyPicture, hasTextSelection, pastedPicture } from "./clipboard.ts";
import { onEscape } from "./escape.ts";
import { pictureToCanvas, scalePicture } from "./pictures.ts";
import type { PaintMode } from "./usePaintTools.ts";

/** How long "Copied" shows, in ms. */
const COPIED_FOR = 2500;
/** How large something pasted can be scaled up to, in tiles. */
const MAX_TILES = 4;

/** Something pasted or picked up that isn't placed yet, so it can still move. */
export interface Floating extends Region {
  /** As it was pasted or picked up, before scaling. */
  original: Picture;
  scale: number;
  /** The original at that scale, and as a canvas to draw. */
  picture: Picture;
  canvas: HTMLCanvasElement;
  /** Where it was picked up, and whether it was cut out there. */
  from: (Point & { cut: boolean; target: string }) | null;
}

function floating(
  original: Picture,
  scale: number,
  at: Point,
  from: Floating["from"],
): Floating {
  const picture = scalePicture(original, scale);
  const { width, height } = picture;
  const canvas = pictureToCanvas(picture);
  const { x, y } = at;
  return { original, scale, picture, canvas, from, x, y, width, height };
}

/** The scales from one pixel to a few tiles, for a picture of this size. */
export function scaleRange({ width, height }: Picture, tileSize: number) {
  const side = Math.max(width, height);
  return { min: 1 / side, max: Math.max(1, (MAX_TILES * tileSize) / side) };
}

/**
 * `newStep` is false for everything that belongs to the previous undo step.
 * `touched` are the indexes of the pixels painted in this stroke, also those
 * that already looked like that. `restored` are those the stroke had painted and
 * now took back.
 */
export type OnPaint = (
  pixels: Pixels,
  newStep: boolean,
  touched: ReadonlySet<number>,
  restored?: ReadonlySet<number>,
) => void;

interface Options {
  tileSize: number;
  mode: PaintMode;
  /** What is painted, e.g. a layer: a cut out part only goes back there. */
  target: string;
  getPixels: () => Pixels;
  onPaint: OnPaint;
}

/**
 * Selecting, moving, copying and pasting on a paint canvas. A mask has none
 * of it: its pixels aren't a picture.
 */
export function useSelection({
  tileSize,
  mode,
  target,
  getPixels,
  onPaint,
}: Options) {
  const [selection, setSelection] = useState<Region | null>(null);
  const [moving, setMoving] = useState<Floating | null>(null);
  const [copied, setCopied] = useState<{
    width: number;
    height: number;
    /** The system clipboard refused it. */
    here: boolean;
  } | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), COPIED_FOR);
    return () => clearTimeout(timer);
  }, [copied]);

  const active = mode !== "mask";
  const whole = { x: 0, y: 0, width: tileSize, height: tileSize };

  const place = () => {
    if (!moving || !active) return;
    // Something cut out and placed is one undo step with the cutting.
    const newStep = !moving.from?.cut;
    const touched = new Set<number>();
    const pixels = pastePicture(getPixels(), moving.picture, moving, touched);
    onPaint(pixels, newStep, touched);
    setMoving(null);
    setSelection(clipRegion(moving, tileSize));
  };

  /** Puts back what was picked up, or drops what was pasted. */
  const cancel = () => {
    if (!moving) return;
    const { from, original } = moving;
    if (from?.cut && from.target === target) {
      const touched = new Set<number>();
      const pixels = pastePicture(getPixels(), original, from, touched);
      onPaint(pixels, false, touched);
    }
    setMoving(null);
    if (from) {
      const { width, height } = original;
      setSelection({ x: from.x, y: from.y, width, height });
    }
  };

  const clear = (region: Region) => {
    const touched = new Set<number>();
    onPaint(clearRegion(getPixels(), region, touched), true, touched);
  };

  /** Lifts the selection to move it. Only a transparent layer gets a hole. */
  const pickUp = (): Floating | null => {
    if (!selection) return null;
    const picture = cropPixels(getPixels(), selection);
    const cut = mode === "transparent";
    if (cut) clear(selection);
    const { x, y } = selection;
    const lifted = floating(picture, 1, { x, y }, { x, y, cut, target });
    setMoving(lifted);
    setSelection(null);
    return lifted;
  };

  const copy = () => {
    const region = moving ?? selection ?? whole;
    const picture = moving ? moving.picture : cropPixels(getPixels(), region);
    const { width, height } = picture;
    void copyPicture(picture, region).then((ok) =>
      setCopied({ width, height, here: !ok }),
    );
  };

  const deleteSelected = () => {
    if (mode !== "transparent" || !selection) return;
    clear(selection);
  };

  const setScale = (scale: number) => {
    setMoving((current) => {
      if (!current) return current;
      const { min, max } = scaleRange(current.original, tileSize);
      const next = Math.min(max, Math.max(min, scale));
      // Around its center, so it stays where it is.
      const centerX = current.x + current.width / 2;
      const centerY = current.y + current.height / 2;
      const scaled = floating(current.original, next, current, current.from);
      scaled.x = Math.round(centerX - scaled.width / 2);
      scaled.y = Math.round(centerY - scaled.height / 2);
      return scaled;
    });
  };

  // A picture from pixelworld lands where it was copied from, at its size.
  // Any other covers the tile, and can be scaled from there.
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    if (!active || isTyping(event.target)) return;
    event.preventDefault();
    void pastedPicture(event.clipboardData).then((pasted) => {
      if (!pasted) return;
      if (moving) place();
      const { picture, at } = pasted;
      const cover = Math.max(
        tileSize / picture.width,
        tileSize / picture.height,
      );
      const next = floating(picture, at ? 1 : cover, { x: 0, y: 0 }, null);
      next.x = at?.x ?? Math.round((tileSize - next.width) / 2);
      next.y = at?.y ?? Math.round((tileSize - next.height) / 2);
      setMoving(next);
      setSelection(null);
    });
  });
  useEffect(() => {
    const listener = (event: ClipboardEvent) => onPaste(event);
    window.addEventListener("paste", listener);
    return () => window.removeEventListener("paste", listener);
  }, []);

  // Escape cancels moving, then the selection, before it closes the editor.
  const onCancel = useEffectEvent(() => {
    if (!active) return false;
    if (moving) cancel();
    else if (selection) setSelection(null);
    else return false;
    return true;
  });
  useEffect(() => onEscape(() => onCancel()), []);

  return {
    /** On a mask, both stay as they are until it is a picture again. */
    selection: active ? selection : null,
    floating: active ? moving : null,
    copied,
    canDelete: active && mode === "transparent" && !!selection,
    select: setSelection,
    pickUp,
    moveTo(x: number, y: number) {
      setMoving((f) => f && (f.x === x && f.y === y ? f : { ...f, x, y }));
    },
    setScale,
    place,
    cancel,
    copy,
    deleteSelected,
    /**
     * What a stroke or fill starting at `point` may change: the inside of the
     * selection if it starts there, else the outside.
     */
    allowedFrom(point: Point): Allowed | undefined {
      if (!active || !selection) return undefined;
      const inside = isInside(point, selection);
      return (x, y) => isInside({ x, y }, selection) === inside;
    },
    /** Handles the keys for all of this; true if it took the key. */
    handleKey(event: KeyboardEvent): boolean {
      if (!active) return false;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.code === "KeyC") {
        if (hasTextSelection()) return false;
        copy();
      } else if (mod && event.code === "KeyA") {
        setSelection(whole);
      } else if (event.key === "Delete" || event.key === "Backspace") {
        if (mode !== "transparent" || !selection) return false;
        deleteSelected();
      } else if (moving && event.key === "Enter") {
        place();
      } else if (moving && mod && event.code === "KeyZ" && !event.shiftKey) {
        cancel();
      } else {
        return false;
      }
      event.preventDefault();
      return true;
    },
  };
}

export type Selection = ReturnType<typeof useSelection>;
