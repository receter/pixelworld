import { useEffect, useRef } from "react";
import { useIntl } from "react-intl";

import type { GameClient } from "../game/GameClient.ts";
import { GameView } from "../game/GameView.ts";

export function GameCanvas({ client }: { client: GameClient }) {
  const intl = useIntl();
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const view = new GameView(ref.current!, client);
    return () => view.destroy();
  }, [client]);

  return (
    <canvas
      ref={ref}
      aria-label={intl.formatMessage({ id: "hud.world" })}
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
