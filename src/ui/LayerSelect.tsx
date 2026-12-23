import { FormattedMessage, useIntl } from "react-intl";

import type { EditLayer } from "../game/GameClient.ts";
import styles from "./LayerSelect.module.css";
import panel from "./SidePanel.module.css";

/** In the order they are stacked. */
const LAYERS: EditLayer[] = ["top", "hitbox", "bottom"];

/**
 * The layers and the hitbox as a small stack each, so it is clear which one
 * is above players. `hitboxOff` says why there is no hitbox to paint.
 */
export function LayerSelect({
  layer,
  hitboxOff,
  onChange,
}: {
  layer: EditLayer;
  hitboxOff: "origin" | "empty" | null;
  onChange: (layer: EditLayer) => void;
}) {
  const { formatMessage: t } = useIntl();
  return (
    <fieldset className={styles.layers}>
      <legend className={panel.heading}>
        <FormattedMessage id="editor.layer" />
      </legend>
      {LAYERS.map((id) => {
        const off = id === "hitbox" && hitboxOff;
        return (
          <label
            key={id}
            className={styles.option}
            title={t({
              id: off
                ? off === "origin"
                  ? "editor.walkableOrigin"
                  : "editor.paintFirst"
                : `editor.${id}LayerHint`,
            })}
          >
            <input
              type="radio"
              name="layer"
              checked={layer === id}
              disabled={!!off}
              onChange={() => onChange(id)}
            />
            <span className={styles.name}>
              <strong>
                <FormattedMessage id={`editor.${id}Layer`} />
              </strong>
              <small>
                <FormattedMessage id={`editor.${id}LayerShort`} />
              </small>
            </span>
            <LayerStack highlight={id} />
          </label>
        );
      })}
    </fieldset>
  );
}

/** Both layers seen from the side, a player and something blocking between. */
function LayerStack({ highlight }: { highlight: EditLayer }) {
  const plane = (y: number, id: EditLayer) => (
    <polygon
      className={id === highlight ? styles.planeOn : styles.planeOff}
      points={`22,${y} 42,${y + 10} 22,${y + 20} 2,${y + 10}`}
    />
  );
  return (
    <svg
      className={styles.stack}
      viewBox="0 0 44 44"
      width={44}
      height={44}
      aria-hidden
    >
      {plane(23, "bottom")}
      <polygon
        className={highlight === "hitbox" ? styles.blockOn : styles.blockOff}
        points="32,29 39,32.5 32,36 25,32.5"
      />
      <rect className={styles.player} x={16} y={24} width={4} height={9} />
      <rect className={styles.player} x={15} y={19} width={6} height={5} />
      {plane(1, "top")}
    </svg>
  );
}
