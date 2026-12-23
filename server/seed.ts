import { ORIGIN } from "../shared/protocol.ts";
import { MAIN_WORLD } from "../shared/worlds.ts";
import { hashPassword } from "./auth.ts";
import type { Store } from "./db.ts";

/**
 * Starts open to building, as everything was before there were rights, and
 * stays public.
 */
export const FIRST_WORLD = { name: MAIN_WORLD, tileSize: 32 };
/** Also gets the worlds of deleted players. */
export const FIRST_PLAYER = {
  name: "receter",
  // The default is for development only: it is public, so production sets its own.
  password: process.env.FIRST_PLAYER_PASSWORD || "12345",
};

/**
 * Creates the first player, the first world and its origin tile, if missing.
 * The first world belongs to the first player.
 */
export function seed(store: Store) {
  if (!store.findUserByName(FIRST_PLAYER.name)) {
    store.createUser(FIRST_PLAYER.name, hashPassword(FIRST_PLAYER.password));
    console.log(`[seed] created player "${FIRST_PLAYER.name}"`);
  }
  const owner = store.findUserByName(FIRST_PLAYER.name)!;

  let world = store.findWorld(FIRST_WORLD.name);
  if (!world) {
    const id = store.createWorld(
      FIRST_WORLD.name,
      FIRST_WORLD.tileSize,
      owner.id,
      null,
    );
    store.setWorldAccess(id, true, "builder");
    world = store.findWorld(FIRST_WORLD.name)!;
    console.log(
      `[seed] created world "${world.name}" (${world.tile_size}px tiles)`,
    );
  }
  // Worlds from before there were owners.
  if (world.owner_id === null) {
    store.setWorldOwner(world.id, owner.id);
    store.setWorldAccess(world.id, true, "builder");
    console.log(
      `[seed] "${world.name}" is public and belongs to ${owner.name}`,
    );
  } else if (world.is_public !== 1) {
    // From before it was always public.
    store.setWorldAccess(world.id, true, world.public_role);
    console.log(`[seed] "${world.name}" is public again`);
  }
  addOrigin(store, world.id, world.tile_size);
}

/** Every world starts with a grass tile at the origin, where everyone arrives. */
export function addOrigin(store: Store, worldId: number, tileSize: number) {
  if (store.hasTile(worldId, ORIGIN.x, ORIGIN.y)) return;
  store.upsertTile(
    worldId,
    {
      ...ORIGIN,
      pixels: grassPixels(tileSize),
      animation: null,
      walkable: true,
      hitbox: null,
      interaction: null,
      top: null,
    },
    null,
  );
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
