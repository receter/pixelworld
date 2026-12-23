import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircle, faSquare } from "@fortawesome/sharp-solid-svg-icons";
import { FormattedMessage, useIntl } from "react-intl";

import styles from "./BrushBar.module.css";
import ui from "./ui.module.css";
import { BRUSH_SHAPES, MAX_BRUSH, type PaintTools } from "./usePaintTools.ts";

/**
 * The size and shape of the brush, under the tools. Tools without one keep the
 * row's space, so the canvas doesn't move when switching tools.
 */
export function BrushBar({ tools }: { tools: PaintTools }) {
  const { formatMessage: t } = useIntl();
  const { size, shape } = tools.brush;
  const hidden = tools.brushTool === null;
  return (
    <div className={styles.brush} inert={hidden} data-hidden={hidden}>
      <label className={styles.size} title={t({ id: "editor.brushHint" })}>
        <FormattedMessage id="editor.brushSize" />
        <input
          type="range"
          min={1}
          max={MAX_BRUSH}
          step={1}
          value={size}
          onChange={(e) => tools.setBrushSize(Number(e.target.value))}
        />
        <output>
          <FormattedMessage id="editor.brushWidth" values={{ width: size }} />
        </output>
      </label>
      <div role="group" aria-label={t({ id: "editor.brushShape" })}>
        {BRUSH_SHAPES.map((option) => (
          <button
            key={option}
            className={`${ui.button} ${ui.tool} ${styles.shape}`}
            aria-pressed={shape === option}
            aria-label={t({ id: `editor.${option}` })}
            title={t({ id: `editor.${option}` })}
            onClick={() => tools.setBrushShape(option)}
          >
            <FontAwesomeIcon icon={option === "round" ? faCircle : faSquare} />
          </button>
        ))}
      </div>
    </div>
  );
}
