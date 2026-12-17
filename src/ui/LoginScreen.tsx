import { type FormEvent, useState } from "react";
import { FormattedMessage } from "react-intl";

import type { GameClient, UiState } from "../game/GameClient.ts";
import { FooterLinks } from "./FooterLinks.tsx";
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
        <OriginTile />
        <h1 className={styles.title}>Pixelworld</h1>
        <p className={styles.subtitle}>
          <FormattedMessage
            id="login.entering"
            values={{ world: client.worldName }}
          />
        </p>

        {state.savedName && (
          <>
            <button
              type="button"
              className={`${ui.button} ${ui.primary} ${styles.wide}`}
              disabled={busy}
              onClick={() => client.resume()}
            >
              <FormattedMessage
                id="login.continueAs"
                values={{ name: state.savedName }}
              />
            </button>
            <p className={styles.or}>
              <FormattedMessage id="login.or" />
            </p>
          </>
        )}

        <a
          className={`${ui.button} ${state.savedName ? "" : ui.primary} ${styles.wide}`}
          href={client.googleUrl()}
        >
          <FormattedMessage id="login.google" />
        </a>
        <p className={styles.or}>
          <FormattedMessage id="login.orPassword" />
        </p>

        <label className={styles.field}>
          <span>
            <FormattedMessage id="login.name" />
          </span>
          <input
            className={ui.input}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="username"
            spellCheck={false}
          />
        </label>
        <label className={styles.field}>
          <span>
            <FormattedMessage id="login.password" />
          </span>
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
            <FormattedMessage
              id={`notice.${state.authError}`}
              values={{ world: client.worldName }}
            />
          </p>
        )}

        <button
          type="submit"
          className={`${ui.button} ${styles.wide}`}
          disabled={busy || !name.trim() || !password}
        >
          <FormattedMessage id={busy ? "login.connecting" : "login.submit"} />
        </button>
        <FooterLinks />
      </form>
    </main>
  );
}

/** The green origin tile with your character standing on it. */
export function OriginTile() {
  return (
    <div className={styles.origin} aria-hidden>
      <div className={styles.sprite} />
    </div>
  );
}
