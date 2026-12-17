import type { GameClient, UiState } from "../game/GameClient.ts";
import styles from "./Hud.module.css";
import ui from "./ui.module.css";

interface Props {
  client: GameClient;
  ui: UiState;
}

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen();
}

const Key = ({ children }: { children: string }) => (
  <kbd className={ui.kbd}>{children}</kbd>
);

export function Hud({ client, ui: state }: Props) {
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
          {state.playerCount} {state.playerCount === 1 ? "player" : "players"}{" "}
          online
        </div>
      </div>

      <div className={styles.modes} role="group" aria-label="Mode">
        <button
          className={`${ui.button} ${styles.mode}`}
          aria-pressed={!edit}
          onClick={() => client.setMode("play")}
        >
          Play
        </button>
        <button
          className={`${ui.button} ${styles.mode}`}
          aria-pressed={edit}
          onClick={() => client.setMode("edit")}
        >
          Edit
        </button>
      </div>

      <div className={styles.actions}>
        <button className={ui.button} onClick={toggleFullscreen}>
          Fullscreen
        </button>
        {!state.hasGoogle && (
          <button
            className={ui.button}
            onClick={() => location.assign(client.googleUrl(true))}
          >
            Connect Google
          </button>
        )}
        <button className={ui.button} onClick={() => client.logout()}>
          Log out
        </button>
      </div>

      <div className={`${ui.panel} ${styles.help}`}>
        {edit ? (
          <>
            <span>
              <strong>Click</strong> a cell to paint it
            </span>
            <span>
              <strong>Drag</strong> or <Key>WASD</Key> to pan
            </span>
            <span>
              <strong>Wheel</strong> to zoom
            </span>
            <span>
              <Key>E</Key> back to play
            </span>
            {state.hovered && (
              <span className={styles.cell}>
                cell ({state.hovered.x}, {state.hovered.y})
              </span>
            )}
          </>
        ) : (
          <>
            <span>
              <Key>WASD</Key> / arrows to walk
            </span>
            <span>
              <Key>Shift</Key> to run
            </span>
            <span>
              <strong>Right-click</strong> to interact
            </span>
            <span>
              <Key>E</Key> edit mode
            </span>
            <span>
              <Key>F</Key> fullscreen
            </span>
          </>
        )}
      </div>

      {state.status === "reconnecting" && (
        <div className={styles.banner} role="status">
          Connection lost, reconnecting…
        </div>
      )}
      {state.toast && (
        <div key={state.toast.id} className={styles.toast} role="alert">
          {state.toast.text}
        </div>
      )}
    </>
  );
}
