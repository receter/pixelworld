import { useEffect, useRef } from "react";

import type { GameClient } from "../game/GameClient.ts";
import { GameView } from "../game/GameView.ts";

export function GameCanvas({ client }: { client: GameClient }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const view = new GameView(ref.current!, client);
    return () => view.destroy();
  }, [client]);

  return (
    <canvas
      ref={ref}
      aria-label="Game world"
      style={{
        position: "fixed",
        inset: 0,
        width: "100vw",
        height: "100vh",
        display: "block",
        touchAction: "none",
      }}
    />
  );
}
