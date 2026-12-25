import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faEraser,
  faEyeDropper,
  faFillDrip,
  faMoon,
  faPencil,
  faSquareDashed,
  faSun,
} from "@fortawesome/sharp-solid-svg-icons";
import { useIntl } from "react-intl";

import type { MessageId } from "../i18n/en.ts";
import styles from "./ToolButtons.module.css";
import ui from "./ui.module.css";
import type { PaintTools, Tool } from "./usePaintTools.ts";

const ICONS: Record<Tool, IconDefinition> = {
  pencil: faPencil,
  eraser: faEraser,
  fill: faFillDrip,
  darken: faMoon,
  lighten: faSun,
  picker: faEyeDropper,
  select: faSquareDashed,
};

/** On a mask, drawing and erasing are about what blocks players. */
const nameOf = (tool: Tool, mask: boolean): MessageId =>
  !mask
    ? `editor.${tool}`
    : tool === "eraser"
      ? "editor.makeFree"
      : "editor.makeSolid";

/**
 * The tools to choose from: icons in a row, or large with their names. A mask
 * has only two, which always show their names.
 */
export function ToolButtons({
  tools,
  large = false,
  columns = 3,
}: {
  tools: PaintTools;
  large?: boolean;
  /** Of the large ones. */
  columns?: number;
}) {
  const { formatMessage: t } = useIntl();
  const mask = tools.mode === "mask";
  return (
    <div
      className={large ? styles.large : ui.toolbar}
      style={
        large
          ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }
          : undefined
      }
      role="group"
      aria-label={t({ id: "editor.tools" })}
    >
      {tools.tools.map(({ id, key }) => {
        const name = t({ id: nameOf(id, mask) });
        return (
          <button
            key={id}
            className={`${ui.button} ${ui.tool} ${large ? "" : styles.icon}`}
            aria-pressed={tools.tool === id}
            aria-label={name}
            title={`${name} (${key})`}
            onClick={() => tools.setTool(id)}
          >
            <FontAwesomeIcon icon={ICONS[id]} />
            {(large || mask) && <span>{name}</span>}
          </button>
        );
      })}
    </div>
  );
}
