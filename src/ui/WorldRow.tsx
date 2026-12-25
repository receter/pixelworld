import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faLocationDot } from "@fortawesome/sharp-solid-svg-icons";
import type { ReactNode } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import type { WorldSummary } from "../../shared/protocol.ts";
import type { GameClient } from "../game/GameClient.ts";
import ui from "./ui.module.css";
import styles from "./WorldMenu.module.css";

/** A world or area to go to, or the one the player is in. */
export function WorldRow({
  client,
  world,
  title,
  here,
  instead,
  children,
}: {
  client: GameClient;
  world: WorldSummary;
  title: string;
  here: boolean;
  /** Shown in place of the button when the player can't go there from here. */
  instead?: ReactNode;
  /** The small line under the name. */
  children: ReactNode;
}) {
  const { formatMessage: t } = useIntl();
  return (
    <li className={here ? styles.current : undefined}>
      <span className={styles.rowText}>
        <strong>{title}</strong>
        <small>{children}</small>
      </span>
      {here ? (
        <span className={styles.here}>
          <FontAwesomeIcon icon={faLocationDot} />
          <FormattedMessage id="worldMenu.here" />
        </span>
      ) : instead ? (
        <span className={styles.instead}>{instead}</span>
      ) : (
        <button
          className={ui.button}
          onClick={() => client.enterWorld(world.name)}
          aria-label={t({ id: "worldMenu.goTo" }, { world: title })}
        >
          <FormattedMessage id="worldMenu.go" />
        </button>
      )}
    </li>
  );
}
