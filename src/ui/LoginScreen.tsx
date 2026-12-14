import { type FormEvent, useEffect, useRef, useState } from "react";

import type { GameClient, UiState } from "../game/GameClient.ts";
import { playerHue, playerSprite } from "../game/sprites.ts";
import styles from "./LoginScreen.module.css";
import ui from "./ui.module.css";

interface Props {
  client: GameClient;
  ui: UiState;
}

export function LoginScreen({ client, ui: state }: Props) {
  const [name, setName] = useState(state.savedName ?? "");
  const [password, setPassword] = useState("");
  const busy = state.status === "connecting";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy) client.login(name.trim(), password);
  };

  return (
    <main className={styles.screen}>
      <form className={`${ui.panel} ${styles.card}`} onSubmit={submit}>
        <OriginTile name={name.trim() || "player"} />
        <h1 className={styles.title}>Pixelworld</h1>
        <p className={styles.subtitle}>
          Entering <strong>{client.worldName}</strong>
        </p>

        {state.savedName && (
          <>
            <button
              type="button"
              className={`${ui.button} ${ui.primary} ${styles.wide}`}
              disabled={busy}
              onClick={() => client.resume()}
            >
              Continue as {state.savedName}
            </button>
            <p className={styles.or}>or log in</p>
          </>
        )}

        <label className={styles.field}>
          <span>Name</span>
          <input
            className={ui.input}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="username"
            autoFocus={!state.savedName}
            spellCheck={false}
          />
        </label>
        <label className={styles.field}>
          <span>Password</span>
          <input
            className={ui.input}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>

        {state.authError && (
          <p className={styles.error} role="alert">
            {state.authError}
          </p>
        )}

        <button
          type="submit"
          className={`${ui.button} ${state.savedName ? "" : ui.primary} ${styles.wide}`}
          disabled={busy || !name.trim() || !password}
        >
          {busy ? "Connecting…" : "Enter world"}
        </button>
      </form>
    </main>
  );
}

/** The green origin tile with your character standing on it. */
function OriginTile({ name }: { name: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const ctx = ref.current!.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, 16, 16);
    ctx.drawImage(playerSprite(playerHue(name), "down", "stand"), 0, 0);
  }, [name]);

  return (
    <div className={styles.origin} aria-hidden>
      <canvas ref={ref} width={16} height={16} className={styles.sprite} />
    </div>
  );
}
