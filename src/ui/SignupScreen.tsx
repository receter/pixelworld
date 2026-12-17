import { type FormEvent, use, useState } from "react";
import { FormattedMessage } from "react-intl";

import { PLAYER_NAME_PATTERN } from "../../shared/protocol.ts";
import type { GameClient, UiState } from "../game/GameClient.ts";
import { LanguageContext, LEGAL_PAGES } from "../i18n/language.ts";
import { FooterLinks } from "./FooterLinks.tsx";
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
  const pages = LEGAL_PAGES[use(LanguageContext).language];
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
        <h1 className={styles.title}>
          <FormattedMessage id="signup.title" />
        </h1>
        <p className={styles.subtitle}>
          <FormattedMessage id="signup.subtitle" />
        </p>

        <label className={styles.field}>
          <span>
            <FormattedMessage id="login.name" />
          </span>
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
          <FormattedMessage id="signup.nameRules" />
        </p>

        {signup.needsCode && (
          <label className={styles.field}>
            <span>
              <FormattedMessage id="signup.code" />
            </span>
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
            <FormattedMessage
              id={`notice.${signup.error}`}
              values={{ world: client.worldName }}
            />
          </p>
        )}

        <p className={styles.hint}>
          <FormattedMessage
            id="signup.accept"
            values={{
              terms: (text) => (
                <a href={pages.terms} target="_blank">
                  {text}
                </a>
              ),
              privacy: (text) => (
                <a href={pages.privacy} target="_blank">
                  {text}
                </a>
              ),
            }}
          />
        </p>

        <button
          type="submit"
          className={`${ui.button} ${ui.primary} ${styles.wide}`}
          disabled={busy || !complete}
        >
          <FormattedMessage id={busy ? "login.connecting" : "login.submit"} />
        </button>
        <button
          type="button"
          className={`${ui.button} ${styles.wide}`}
          disabled={busy}
          onClick={() => client.cancelSignup()}
        >
          <FormattedMessage id="signup.cancel" />
        </button>
        <FooterLinks />
      </form>
    </main>
  );
}
