import { FormattedMessage, useIntl } from "react-intl";

import type { InventoryEntry, Item } from "../../shared/protocol.ts";
import type { GameClient } from "../game/GameClient.ts";
import styles from "./Inventory.module.css";
import panel from "./SidePanel.module.css";
import { SidePanel } from "./SidePanel.tsx";
import { Thumbnail } from "./Thumbnail.tsx";
import ui from "./ui.module.css";

interface Props {
  client: GameClient;
  entries: InventoryEntry[];
  items: Item[];
}

/** What the player carries, to drop one in front of them. */
export function Inventory({ client, entries, items }: Props) {
  const { formatMessage: t } = useIntl();

  return (
    <SidePanel
      client={client}
      label={t({ id: "inventory.title" })}
      title={<FormattedMessage id="inventory.title" />}
      onClose={() => client.closeInventory()}
    >
      {entries.length === 0 ? (
        <p className={`${panel.empty} ${styles.empty}`}>
          <FormattedMessage id="inventory.empty" />
        </p>
      ) : (
        <ul className={styles.list}>
          {entries.map(({ itemId, count }) => {
            const item = items.find(({ id }) => id === itemId);
            if (!item) return null;
            return (
              <li key={itemId} className={styles.entry}>
                <Thumbnail pixels={item.pixels} />
                <span className={styles.name}>{item.name}</span>
                <span className={styles.count}>×{count}</span>
                <button
                  className={ui.button}
                  onClick={() => client.dropItem(itemId)}
                  title={t({ id: "inventory.dropHint" })}
                >
                  <FormattedMessage id="inventory.drop" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </SidePanel>
  );
}
