import { type FormEvent, useState } from "react";

import { PLAYER_NAME_PATTERN } from "../../shared/protocol.ts";
import type { GameClient, UiState } from "../game/GameClient.ts";
import styles from "./LoginScreen.module.css";
import { OriginTile } from "./LoginScreen.tsx";
import ui from "./ui.module.css";

interface Props {
  client: GameClient;
  ui: UiState;
  signup: NonNullable<UiState["signup"]>;
}

/** Someone new signed in with Google and chooses the name others will see. */
export function SignupScreen({ client, ui: state, signup }: Props) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const busy = state.status === "connecting";
  const complete =
    PLAYER_NAME_PATTERN.test(name.trim()) && (!signup.needsCode || code.trim());

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!busy && complete) client.signup(name.trim(), code.trim());
  };

  return (
    <main className={styles.screen}>
      <form className={`${ui.panel} ${styles.card}`} onSubmit={submit}>
        <OriginTile />
        <h1 className={styles.title}>Welcome</h1>
        <p className={styles.subtitle}>Choose your player name</p>

        <label className={styles.field}>
          <span>Name</span>
          <input
            className={ui.input}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={16}
            autoComplete="off"
            autoFocus
            spellCheck={false}
          />
        </label>
        <p className={styles.hint}>
          3 to 16 letters, digits, _ or -. You can't change it later.
        </p>

        {signup.needsCode && (
          <label className={styles.field}>
            <span>Invite code</span>
            <input
              className={ui.input}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
        )}

        {signup.error && (
          <p className={styles.error} role="alert">
            {signup.error}
          </p>
        )}

        <button
          type="submit"
          className={`${ui.button} ${ui.primary} ${styles.wide}`}
          disabled={busy || !complete}
        >
          {busy ? "Connecting…" : "Enter world"}
        </button>
        <button
          type="button"
          className={`${ui.button} ${styles.wide}`}
          disabled={busy}
          onClick={() => client.cancelSignup()}
        >
          Cancel
        </button>
        <p className={styles.hint}>
          Already have a player? Cancel, log in with your password, then press
          Connect Google in the game.
        </p>
      </form>
    </main>
  );
}
