import { FormattedMessage, useIntl } from "react-intl";

import type { Item } from "../../shared/protocol.ts";
import type { GameClient } from "../game/GameClient.ts";
import styles from "./Items.module.css";
import panel from "./SidePanel.module.css";
import { SidePanel } from "./SidePanel.tsx";
import { Thumbnail } from "./Thumbnail.tsx";
import ui from "./ui.module.css";

interface Props {
  client: GameClient;
  items: Item[];
  selected: number | null;
}

/** All items of the world, to place or change one or to draw a new one. */
export function ItemLibrary({ client, items, selected }: Props) {
  const { formatMessage: t } = useIntl();
  const item = items.find(({ id }) => id === selected);

  return (
    <SidePanel
      client={client}
      label={t({ id: "items.title" })}
      title={<FormattedMessage id="items.title" />}
      onClose={() => client.closeItems()}
    >
      <div className={styles.library}>
        <button className={ui.button} onClick={() => client.editItem(null)}>
          <FormattedMessage id="items.create" />
        </button>
        {items.length === 0 ? (
          <p className={panel.empty}>
            <FormattedMessage id="items.empty" />
          </p>
        ) : (
          <ul className={`${panel.libraryGrid} ${styles.grid}`}>
            {items.map(({ id, name, pixels }) => (
              <li key={id} className={panel.entry}>
                <button
                  className={panel.entryUse}
                  aria-pressed={id === selected}
                  onClick={() => client.openItems(id)}
                  title={name}
                >
                  <Thumbnail pixels={pixels} />
                  <span className={panel.entryName}>{name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {item && (
        <section className={styles.details}>
          <div>
            <strong>{item.name}</strong>
            <small>
              <FormattedMessage id={`items.${item.kind}`} />
            </small>
          </div>
          <button
            className={ui.button}
            onClick={() => client.editItem(item.id)}
          >
            <FormattedMessage id="items.edit" />
          </button>
          <button
            className={`${ui.button} ${ui.primary}`}
            onClick={() => client.startPlacing(item.id)}
          >
            <FormattedMessage id="items.place" />
          </button>
        </section>
      )}
    </SidePanel>
  );
}
