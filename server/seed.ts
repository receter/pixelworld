import { ORIGIN } from "../shared/protocol.ts";
import { hashPassword } from "./auth.ts";
import type { Store } from "./db.ts";

const FIRST_WORLD = { name: "world1", tileSize: 32 };
const FIRST_PLAYER = {
  name: "receter",
  // The default is for development only: it is public, so production sets its own.
  password: process.env.FIRST_PLAYER_PASSWORD || "12345",
};

/** Creates the first world, its origin tile and the first player, if missing. */
export function seed(store: Store) {
  let world = store.findWorld(FIRST_WORLD.name);
  if (!world) {
    const id = store.createWorld(FIRST_WORLD.name, FIRST_WORLD.tileSize);
    world = { id, name: FIRST_WORLD.name, tile_size: FIRST_WORLD.tileSize };
    console.log(
      `[seed] created world "${world.name}" (${world.tile_size}px tiles)`,
    );
  }

  if (!store.hasTile(world.id, ORIGIN.x, ORIGIN.y)) {
    store.upsertTile(
      world.id,
      {
        ...ORIGIN,
        pixels: grassPixels(world.tile_size),
        walkable: true,
        hitbox: null,
        interaction: null,
        top: null,
      },
      null,
    );
    console.log(`[seed] created origin tile in "${world.name}"`);
  }

  if (!store.findUserByName(FIRST_PLAYER.name)) {
    store.createUser(FIRST_PLAYER.name, hashPassword(FIRST_PLAYER.password));
    console.log(`[seed] created player "${FIRST_PLAYER.name}"`);
  }
}

/** A green tile with a few grass tufts, deterministic so every seed looks the same. */
export function grassPixels(size: number): Uint8Array {
  const base = [106, 190, 48];
  const dark = [75, 150, 38];
  const light = [143, 214, 82];
  const pixels = new Uint8Array(size * size * 4);

  const set = (x: number, y: number, [r, g, b]: number[]) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    pixels[i] = r;
    pixels[i + 1] = g;
    pixels[i + 2] = b;
    pixels[i + 3] = 255;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) set(x, y, base);
  }

  // Small seeded PRNG (mulberry32) so tufts land in the same places every time.
  let state = 0x9e3779b9;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const tufts = Math.round((size * size) / 160);
  for (let i = 0; i < tufts; i++) {
    const x = 1 + Math.floor(random() * (size - 3));
    const y = 1 + Math.floor(random() * (size - 3));
    set(x, y + 1, dark);
    set(x + 1, y, dark);
    set(x + 2, y + 1, dark);
    set(x + 1, y + 1, dark);
  }
  const specks = Math.round((size * size) / 110);
  for (let i = 0; i < specks; i++) {
    set(
      Math.floor(random() * size),
      Math.floor(random() * size),
      random() < 0.5 ? light : dark,
    );
  }
  return pixels;
}
