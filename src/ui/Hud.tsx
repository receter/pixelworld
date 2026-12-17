import { FormattedMessage, useIntl } from "react-intl";

import type { GameClient, UiState } from "../game/GameClient.ts";
import { FooterLinks } from "./FooterLinks.tsx";
import styles from "./Hud.module.css";
import ui from "./ui.module.css";

interface Props {
  client: GameClient;
  ui: UiState;
}

const PLAY_HELP = [
  "help.walk",
  "help.run",
  "help.interact",
  "help.editMode",
  "help.fullscreen",
] as const;

const EDIT_HELP = [
  "help.paint",
  "help.pan",
  "help.zoom",
  "help.backToPlay",
] as const;

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen();
}

export function Hud({ client, ui: state }: Props) {
  const intl = useIntl();
  const edit = state.mode === "edit";

  return (
    <>
      <div className={`${ui.panel} ${styles.status}`}>
        <div className={styles.name}>
          <span className={styles.online} aria-hidden />
          {state.savedName}
        </div>
        <div className={styles.meta}>
          {state.world?.name} · ({state.position.x}, {state.position.y})
        </div>
        <div className={styles.meta}>
          <FormattedMessage
            id="hud.players"
            values={{ count: state.playerCount }}
          />
        </div>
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
          onClick={() => client.setMode("edit")}
        >
          <FormattedMessage id="hud.edit" />
        </button>
      </div>

      <div className={styles.actions}>
        <button className={ui.button} onClick={toggleFullscreen}>
          <FormattedMessage id="hud.fullscreen" />
        </button>
        {!state.hasGoogle && (
          <button
            className={ui.button}
            onClick={() => location.assign(client.googleUrl(true))}
          >
            <FormattedMessage id="hud.connectGoogle" />
          </button>
        )}
        <button className={ui.button} onClick={() => client.logout()}>
          <FormattedMessage id="hud.logout" />
        </button>
      </div>
      {/* The tile editor covers this corner. */}
      {!state.selected && <FooterLinks className={styles.legal} />}

      <div className={`${ui.panel} ${styles.help}`}>
        {(edit ? EDIT_HELP : PLAY_HELP).map((id) => (
          <span key={id}>
            <FormattedMessage id={id} />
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
