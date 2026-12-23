import { useSyncExternalStore } from "react";

import { MAIN_WORLD } from "../shared/worlds.ts";
import { GameClient } from "./game/GameClient.ts";
import { GameCanvas } from "./ui/GameCanvas.tsx";
import { Hud } from "./ui/Hud.tsx";
import { Inventory } from "./ui/Inventory.tsx";
import { ItemEditor } from "./ui/ItemEditor.tsx";
import { ItemLibrary } from "./ui/ItemLibrary.tsx";
import { LoginScreen } from "./ui/LoginScreen.tsx";
import { MainMenu } from "./ui/MainMenu.tsx";
import { SignupScreen } from "./ui/SignupScreen.tsx";
import { TileEditor } from "./ui/TileEditor.tsx";
import { WorldMenu } from "./ui/WorldMenu.tsx";

const worldName =
  new URLSearchParams(location.search).get("world") ?? MAIN_WORLD;

// One client for the page's lifetime; it logs in right away if it can.
const client = new GameClient(worldName);
client.start();

export default function App() {
  const ui = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const worldNames = [
    ...(ui.worldMenu?.worlds ?? []),
    ...(ui.worldMenu?.subworlds ?? []),
  ].map(({ name }) => name);
  const inWorld =
    ui.world !== null &&
    (ui.status === "online" || ui.status === "reconnecting");

  if (!inWorld && ui.signup) {
    return <SignupScreen client={client} ui={ui} signup={ui.signup} />;
  }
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
          layer={ui.layer}
          newTopHides={ui.newTopHides}
          worldNames={worldNames}
        />
      )}
      {ui.mode === "play" && ui.inventoryOpen && (
        <Inventory client={client} entries={ui.inventory} items={ui.items} />
      )}
      {ui.mode === "edit" && ui.itemView?.view === "library" && (
        <ItemLibrary
          client={client}
          items={ui.items}
          selected={ui.itemView.selected}
        />
      )}
      {ui.itemView?.view === "editor" && (
        <ItemEditor
          key={ui.itemView.id}
          client={client}
          items={ui.items}
          id={ui.itemView.id}
          tileSize={ui.world!.tileSize}
          waiting={ui.itemView.waiting}
          hidden={ui.mode !== "edit" || ui.menu !== null}
        />
      )}
      {ui.menu === "account" && <MainMenu client={client} ui={ui} />}
      {ui.menu === "world" && <WorldMenu client={client} ui={ui} />}
    </>
  );
}
