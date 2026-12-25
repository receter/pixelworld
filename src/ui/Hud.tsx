import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronDown } from "@fortawesome/sharp-solid-svg-icons";
import { useMemo } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import { canBuild } from "../../shared/worlds.ts";
import { defaultAvatar } from "../game/avatar.ts";
import type { GameClient, UiState } from "../game/GameClient.ts";
import { Avatar } from "./Avatar.tsx";
import { DebugInfo } from "./DebugInfo.tsx";
import styles from "./Hud.module.css";
import items from "./Items.module.css";
import ui from "./ui.module.css";
import { WorldIcon } from "./WorldIcon.tsx";

interface Props {
  client: GameClient;
  ui: UiState;
}

const PLAY_HELP = [
  "help.walk",
  "help.run",
  "help.interact",
  "help.inventory",
  "help.editMode",
] as const;

const EDIT_HELP = [
  "help.paint",
  "help.pan",
  "help.zoom",
  "help.backToPlay",
] as const;

const PLACING_HELP = ["help.placeItem", "help.pan", "help.cancel"] as const;

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen();
}

export function Hud({ client, ui: state }: Props) {
  const intl = useIntl();
  const edit = state.mode === "edit";
  const placing = state.itemView?.view === "placing" ? state.itemView : null;
  const placedItem = state.items.find(({ id }) => id === placing?.id);
  const carried = state.inventory.reduce((sum, { count }) => sum + count, 0);
  const help = placing ? PLACING_HELP : edit ? EDIT_HELP : PLAY_HELP;
  const panelOpen =
    state.menu !== null ||
    (edit && (state.selected || (state.itemView && !placing)));
  const building = canBuild(state.world?.access ?? null);
  const name = state.savedName ?? "";
  const fallback = useMemo(() => defaultAvatar(name), [name]);

  return (
    <>
      <div className={styles.corner}>
        {/* The world menu takes its place. */}
        {state.menu !== "world" && (
          <button
            className={`${ui.panel} ${styles.world}`}
            aria-expanded={false}
            onClick={() => client.toggleMenu("world")}
            title={intl.formatMessage({ id: "worldMenu.open" })}
          >
            <WorldIcon client={client} tilesVersion={state.tilesVersion} />
            <span className={styles.worldText}>
              <strong className={styles.name}>{state.world?.name}</strong>
              <span className={styles.meta}>
                <span className={styles.online} aria-hidden />
                <FormattedMessage
                  id="hud.players"
                  values={{ count: state.players.length + 1 }}
                />
              </span>
            </span>
            <span className={styles.more} aria-hidden>
              <FontAwesomeIcon icon={faChevronDown} />
            </span>
          </button>
        )}
        {import.meta.env.DEV && state.menu === null && <DebugInfo />}
      </div>

      <div
        className={styles.modes}
        role="group"
        aria-label={intl.formatMessage({ id: "hud.mode" })}
      >
        <button
          className={`${ui.button} ${styles.mode}`}
          aria-pressed={!edit}
          onClick={() => client.setMode("play")}
        >
          <FormattedMessage id="hud.play" />
        </button>
        <button
          className={`${ui.button} ${styles.mode}`}
          aria-pressed={edit}
          disabled={!building}
          title={
            building ? undefined : intl.formatMessage({ id: "hud.noBuild" })
          }
          onClick={() => client.setMode("edit")}
        >
          <FormattedMessage id="hud.edit" />
        </button>
      </div>

      <div className={styles.actions}>
        <button className={ui.button} onClick={toggleFullscreen}>
          <FormattedMessage id="hud.fullscreen" />
        </button>
        <button
          className={styles.avatar}
          aria-expanded={state.menu === "account"}
          onClick={() => client.toggleMenu("account")}
          aria-label={intl.formatMessage({ id: "menu.open" })}
          title={intl.formatMessage({ id: "menu.open" })}
        >
          <Avatar pixels={state.avatar ?? fallback} scale={1} />
        </button>
      </div>
      {!edit && (
        <button
          className={`${ui.button} ${items.open} ${items.inventory}`}
          aria-pressed={state.inventoryOpen}
          onClick={() => client.toggleInventory()}
          title={intl.formatMessage({ id: "inventory.toggle" })}
        >
          <FormattedMessage id="inventory.title" />
          {carried > 0 && <span className={items.carried}>{carried}</span>}
        </button>
      )}
      {edit && !panelOpen && (
        <button
          className={`${ui.button} ${placing ? "" : ui.primary} ${items.open}`}
          onClick={() => client.openItems(placing?.id)}
        >
          <FormattedMessage
            id={placing ? "items.cancelPlacing" : "items.open"}
          />
        </button>
      )}

      <div className={`${ui.panel} ${styles.help}`}>
        {help.map((id) => (
          <span key={id}>
            <FormattedMessage id={id} values={{ item: placedItem?.name }} />
          </span>
        ))}
        {edit && state.hovered && (
          <span className={styles.cell}>
            <FormattedMessage
              id="help.cell"
              values={{
                x: String(state.hovered.x),
                y: String(state.hovered.y),
              }}
            />
          </span>
        )}
      </div>

      {state.status === "reconnecting" && (
        <div className={styles.banner} role="status">
          <FormattedMessage id="hud.reconnecting" />
        </div>
      )}
      {state.toast && (
        <div key={state.toast.id} className={styles.toast} role="alert">
          <FormattedMessage
            id={`notice.${state.toast.notice}`}
            values={{ world: client.worldName }}
          />
        </div>
      )}
    </>
  );
}
