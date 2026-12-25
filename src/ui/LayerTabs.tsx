import { FormattedMessage, useIntl } from "react-intl";

import type { EditLayer } from "../game/GameClient.ts";
import styles from "./LayerTabs.module.css";
import ui from "./ui.module.css";

/** Why there is nothing but the bottom layer to paint. */
export type LayersOff = "origin" | "empty" | null;

const LAYERS: EditLayer[] = ["bottom", "top", "hitbox"];

/** The layers and the solid area, as tabs on the frame around what they hold. */
export function LayerTabs({
  layer,
  off,
  onChange,
}: {
  layer: EditLayer;
  off: LayersOff;
  onChange: (layer: EditLayer) => void;
}) {
  const { formatMessage: t } = useIntl();
  return (
    <div className={styles.tabs}>
      <div role="group" aria-label={t({ id: "editor.layer" })}>
        {LAYERS.map((id) => {
          const disabled =
            id !== "bottom" &&
            (off === "empty" || (off === "origin" && id === "hitbox"));
          return (
            <button
              key={id}
              className={styles.tab}
              aria-pressed={layer === id}
              disabled={disabled}
              onClick={() => onChange(id)}
              title={t({
                id: !disabled
                  ? `editor.${id}LayerHint`
                  : off === "origin"
                    ? "editor.walkableOrigin"
                    : "editor.paintFirst",
              })}
            >
              <LayerName id={id} />
            </button>
          );
        })}
      </div>
      <small>
        <FormattedMessage id="editor.layersOfTile" />
      </small>
    </div>
  );
}

/** Both layers next to each other, for the simple editor. */
export function LayerSwitch({
  layer,
  onChange,
}: {
  layer: EditLayer;
  onChange: (layer: EditLayer) => void;
}) {
  const { formatMessage: t } = useIntl();
  return (
    <div
      className={styles.switch}
      role="group"
      aria-label={t({ id: "editor.layer" })}
    >
      {(["bottom", "top"] as const).map((id) => (
        <button
          key={id}
          className={`${ui.button} ${ui.tool}`}
          aria-pressed={layer === id}
          title={t({ id: `editor.${id}LayerHint` })}
          onClick={() => onChange(id)}
        >
          <LayerName id={id} />
        </button>
      ))}
    </div>
  );
}

function LayerName({ id }: { id: EditLayer }) {
  return (
    <>
      <strong>
        <FormattedMessage id={`editor.${id}Layer`} />
      </strong>
      <small>
        <FormattedMessage id={`editor.${id}LayerShort`} />
      </small>
    </>
  );
}
