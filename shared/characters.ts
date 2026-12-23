// The characters players can look like. Each one is a sprite sheet in
// src/assets with the same layout, see src/game/sprites.ts.

export const CHARACTERS = [
  "mage-red",
  "woman-blonde",
  "man-bald",
  "witch-green",
] as const;

export type Character = (typeof CHARACTERS)[number];

/** For players who haven't chosen one. */
export const DEFAULT_CHARACTER: Character = "mage-red";

export const isCharacter = (value: unknown): value is Character =>
  CHARACTERS.some((character) => character === value);
