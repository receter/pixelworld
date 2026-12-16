import { useSyncExternalStore } from "react";

import { GameClient } from "./game/GameClient.ts";
import { GameCanvas } from "./ui/GameCanvas.tsx";
import { Hud } from "./ui/Hud.tsx";
import { LoginScreen } from "./ui/LoginScreen.tsx";
import { TileEditor } from "./ui/TileEditor.tsx";

const worldName = new URLSearchParams(location.search).get("world") ?? "world1";

// One client for the page's lifetime; it picks up a stored session right away.
const client = new GameClient(worldName);
client.resume();

export default function App() {
  const ui = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const inWorld =
    ui.world !== null &&
    (ui.status === "online" || ui.status === "reconnecting");

  if (!inWorld) return <LoginScreen client={client} ui={ui} />;

  return (
    <>
      <GameCanvas client={client} />
      <Hud client={client} ui={ui} />
      {ui.mode === "edit" && ui.selected && (
        <TileEditor
          key={`${ui.selected.x},${ui.selected.y}`}
          client={client}
          cell={ui.selected}
          tileSize={ui.world!.tileSize}
          tilesVersion={ui.tilesVersion}
          selectedChanges={ui.selectedChanges}
          library={ui.library}
        />
      )}
    </>
  );
}
