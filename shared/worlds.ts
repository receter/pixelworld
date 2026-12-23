// Worlds, their names and who may do what in them. A world named "castle" is
// an overworld; "castle.dungeon" is one of its subworlds. Subworlds share
// everything about access with their overworld.

/** One part of a world name. */
const PART = "[a-z0-9][a-z0-9-]{1,23}";
const WORLD_NAME = new RegExp(`^${PART}(\\.${PART})?$`);
const PART_NAME = new RegExp(`^${PART}$`);

export const isWorldName = (name: unknown): name is string =>
  typeof name === "string" && WORLD_NAME.test(name);

/** A name for a new overworld, or for the part of a subworld after the dot. */
export const isWorldPart = (name: unknown): name is string =>
  typeof name === "string" && PART_NAME.test(name);

/**
 * Where everyone starts and goes when they may not be anywhere else. It is
 * always public, so it can't be made private.
 */
export const MAIN_WORLD = "world1";

/** The overworld a world belongs to, which is itself for an overworld. */
export const overworldOf = (name: string) => name.split(".")[0];

export const isSubworld = (name: string) => name.includes(".");

/** Whether two worlds belong to the same overworld. */
export const sameFamily = (a: string, b: string) =>
  overworldOf(a) === overworldOf(b);

/**
 * Where a portal in `from` may lead: to any overworld, and to subworlds of
 * the same overworld. Others may follow later. Null is the way back, which
 * only subworlds have.
 */
export const isPortalTarget = (from: string, to: string | null) =>
  to === null
    ? isSubworld(from)
    : isWorldName(to) && (!isSubworld(to) || sameFamily(from, to));

/** The tile sizes a new world can have, in pixels. */
export const TILE_SIZES = [16, 24, 32] as const;

/** A right a player can be given in a world. Blocked players can't enter. */
export type Role = "admin" | "builder" | "player" | "blocked";
export const ROLES: Role[] = ["admin", "builder", "player", "blocked"];

/** What everyone may do in a public world. */
export type PublicRole = "builder" | "player";

/** What someone may do in a world they are in. */
export type Access = "owner" | "admin" | "builder" | "player";

export const canBuild = (access: Access | null) =>
  access === "owner" || access === "admin" || access === "builder";

/** Players, their rights and subworlds. */
export const canManage = (access: Access | null) =>
  access === "owner" || access === "admin";

/**
 * Whether `access` may give or take `role`: only the owner makes admins or
 * changes them, and nobody changes the owner.
 */
export const canAssign = (access: Access | null, role: Role | null) =>
  access === "owner" || (access === "admin" && role !== "admin");
