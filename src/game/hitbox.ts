import { type Hitbox, hitboxLength, isBlocked } from "../../shared/movement.ts";
import { type Pixels, sizeOf } from "./paint.ts";
import { blankPixels, type Rgba, TRANSPARENT } from "./pixels.ts";

/** How blocked pixels look, in the editor and in edit mode. */
export const BLOCKED_COLOR: Rgba = [224, 60, 60, 130];

type Collision = { walkable: boolean; hitbox: Hitbox | null };

/** What blocks players as a picture, which is how it is painted. */
export function hitboxToPixels(
  { walkable, hitbox }: Collision,
  tileSize: number,
): Pixels {
  if (walkable) return blankPixels(tileSize, TRANSPARENT);
  if (!hitbox) return blankPixels(tileSize, BLOCKED_COLOR);
  const pixels = blankPixels(tileSize, TRANSPARENT);
  for (let i = 0; i < tileSize * tileSize; i++) {
    const x = i % tileSize;
    const y = Math.floor(i / tileSize);
    if (isBlocked(hitbox, tileSize, x, y)) pixels.set(BLOCKED_COLOR, i * 4);
  }
  return pixels;
}

/**
 * The other way around: every visible pixel blocks. A tile where nothing blocks
 * is walkable, and one where everything does needs no hitbox.
 */
export function pixelsToHitbox(pixels: Pixels) {
  const tileSize = sizeOf(pixels);
  const hitbox = new Uint8ClampedArray(hitboxLength(tileSize));
  let blocked = 0;
  for (let i = 0; i < tileSize * tileSize; i++) {
    if (pixels[i * 4 + 3] === 0) continue;
    hitbox[i >> 3] |= 1 << (i & 7);
    blocked++;
  }
  return {
    walkable: blocked === 0,
    hitbox: blocked > 0 && blocked < tileSize * tileSize ? hitbox : null,
  };
}
