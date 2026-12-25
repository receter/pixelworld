import { FormattedMessage } from "react-intl";

import styles from "./WalkOptions.module.css";

/** Whether players walk over the tile, or what of it they bump into. */
export type Walk = "over" | "bump" | "partly";

/**
 * What players can do on the tile. Only a part of it blocks them with a solid
 * area, which the simple editor doesn't offer but shows if there is one.
 */
export function WalkOptions({
  walk,
  simple,
  origin,
  painted,
  onChange,
}: {
  walk: Walk;
  simple: boolean;
  /** Everyone starts there, so it is always walked over. */
  origin: boolean;
  painted: boolean;
  onChange: (walk: Walk) => void;
}) {
  const options: Walk[] =
    simple && walk !== "partly" ? ["over", "bump"] : ["over", "bump", "partly"];
  return (
    <div className={styles.options} role="radiogroup">
      {options.map((option) => (
        <label key={option} className={styles.option}>
          <input
            type="radio"
            name="walk"
            checked={walk === option}
            disabled={
              option !== "over" && (origin || (option === "partly" && !painted))
            }
            onChange={() => option !== "partly" && onChange(option)}
            // Leads to the solid area, also when there already is one.
            onClick={() => option === "partly" && onChange(option)}
          />
          <span>
            <strong>
              <FormattedMessage
                id={
                  option === "partly" && simple
                    ? "editor.walk.custom"
                    : `editor.walk.${option}`
                }
              />
            </strong>
            <small>
              <FormattedMessage
                id={
                  option === "partly" && simple
                    ? "editor.walk.customHint"
                    : `editor.walk.${option}Hint`
                }
              />
            </small>
          </span>
        </label>
      ))}
      {origin && (
        <p>
          <FormattedMessage id="editor.walkableOrigin" />
        </p>
      )}
    </div>
  );
}
