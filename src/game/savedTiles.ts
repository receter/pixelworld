// Saved tiles: what using one changes in a cell, and whether the cell still
// looks like it. The interaction never belongs to them.

import type {
  Animation,
  Layer,
  LibraryItem,
  TopLayer,
} from "../../shared/protocol.ts";
import {
  type AnimationContent,
  decodeAnimation,
  encodeAnimation,
} from "./animation.ts";
import { decodeTop, type TileContent, type TopContent } from "./GameClient.ts";
import type { Pixels } from "./paint.ts";
import { decodePixels, encodePixels } from "./pixels.ts";

type Content = NonNullable<TileContent>;
type SavedGround = Exclude<LibraryItem, { layer: "top" }>;

/** The saved tile each layer comes from; the same for both is a whole tile. */
export type BasedOn = Record<Layer, number | null>;

/** A layer's pixels and its animation. */
export type Picture = { pixels: Pixels; animation: AnimationContent | null };

const samePicture = (
  picture: Picture,
  pixels: string,
  animation: Animation | null,
) =>
  encodePixels(picture.pixels) === pixels &&
  JSON.stringify(encodeAnimation(picture.animation)) ===
    JSON.stringify(animation);

function sameGround(content: Content, saved: SavedGround, origin: boolean) {
  const walkable = origin || saved.walkable;
  const hitbox = walkable ? null : saved.hitbox;
  return (
    samePicture(content, saved.pixels, saved.animation) &&
    content.walkable === walkable &&
    (content.hitbox && encodePixels(content.hitbox)) === hitbox
  );
}

function sameTop(top: TopContent | null, saved: TopLayer | null) {
  if (!top || !saved) return !top && !saved;
  return (
    samePicture(top, saved.pixels, saved.animation) &&
    top.hideWhenUnder === saved.hideWhenUnder
  );
}

/**
 * The layers a saved tile replaces; undefined ones stay. In the simple editor
 * (`all`) it is always the whole tile, so it looks just like its picture.
 */
function partsOf(item: LibraryItem, all: boolean) {
  if (item.layer === "top") return { ground: undefined, top: item };
  const top = item.layer === "whole" ? item.top : all ? null : undefined;
  return { ground: item, top };
}

/** Whether what the saved tile holds looks just like that in the cell. */
export function matchesSaved(
  content: TileContent,
  item: LibraryItem,
  origin: boolean,
): boolean {
  if (!content) return false;
  const { ground, top } = partsOf(item, false);
  return (
    (!ground || sameGround(content, ground, origin)) &&
    (top === undefined || sameTop(content.top, top))
  );
}

/** The cell with the saved tile in it. */
export function withSaved(
  content: Content,
  item: LibraryItem,
  origin: boolean,
  all: boolean,
): Content {
  const { ground, top } = partsOf(item, all);
  const next = { ...content };
  if (ground) {
    const walkable = origin || ground.walkable;
    next.pixels = decodePixels(ground.pixels);
    next.animation = decodeAnimation(ground.animation);
    next.walkable = walkable;
    next.hitbox =
      walkable || !ground.hitbox ? null : decodePixels(ground.hitbox);
  }
  if (top !== undefined) next.top = top && decodeTop(top);
  return next;
}

/**
 * Whether using the saved tile replaces something painted, and not only layers
 * just as a saved tile left them. `bases` are the ones they come from.
 */
export function replacesWork(
  before: TileContent,
  item: LibraryItem,
  bases: LibraryItem[],
  origin: boolean,
  all: boolean,
): boolean {
  if (!before) return false;
  const known = [item, ...bases].map((saved) => partsOf(saved, false));
  const { ground, top } = partsOf(item, all);
  const groundLost =
    !!ground &&
    !known.some((k) => k.ground && sameGround(before, k.ground, origin));
  const topLost =
    top !== undefined &&
    !!before.top &&
    !known.some((k) => k.top && sameTop(before.top, k.top));
  return groundLost || topLost;
}

/** What the layers come from after using or saving a saved tile. */
export function basedOnNext(
  basedOn: BasedOn,
  { id, layer }: Pick<LibraryItem, "id" | "layer">,
  all: boolean,
): BasedOn {
  if (layer === "whole") return { bottom: id, top: id };
  // Only one of its layers is left, so the other isn't the whole tile either.
  const whole = basedOn.bottom === basedOn.top;
  if (layer === "top")
    return { bottom: whole ? null : basedOn.bottom, top: id };
  return { bottom: id, top: whole || all ? null : basedOn.top };
}
