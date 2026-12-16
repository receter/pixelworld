import { type Dir, DIR_DELTA, type Interaction } from "./protocol.ts";

interface InteractableTile {
  walkable: boolean;
  interaction: Interaction | null;
}

export interface InteractionTarget {
  x: number;
  y: number;
  interaction: Interaction;
}

/**
 * What a player would interact with right now. Used by the server to act and by
 * the client to show the indicator, so both always agree.
 *
 * A tile you can't walk on is used by facing it, a walkable one by standing on
 * it. The one being faced wins when both are possible.
 */
export function interactionTarget(
  player: { x: number; y: number; dir: Dir },
  tileAt: (x: number, y: number) => InteractableTile | undefined,
): InteractionTarget | null {
  const { dx, dy } = DIR_DELTA[player.dir];
  const facedX = player.x + dx;
  const facedY = player.y + dy;
  const faced = tileAt(facedX, facedY);
  if (faced?.interaction && !faced.walkable) {
    return { x: facedX, y: facedY, interaction: faced.interaction };
  }
  const standing = tileAt(player.x, player.y);
  if (standing?.interaction && standing.walkable) {
    return { x: player.x, y: player.y, interaction: standing.interaction };
  }
  return null;
}
