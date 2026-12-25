import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircle, faSquare } from "@fortawesome/sharp-solid-svg-icons";
import { FormattedMessage, useIntl } from "react-intl";

import styles from "./BrushBar.module.css";
import ui from "./ui.module.css";
import {
  BRUSH_SHAPES,
  MAX_BRUSH,
  type PaintTools,
  SIMPLE_SIZES,
} from "./usePaintTools.ts";

/**
 * The size and shape of the brush. It stays, dimmed, for tools without one, so
 * nothing moves when switching tools.
 */
export function BrushBar({ tools }: { tools: PaintTools }) {
  const { formatMessage: t } = useIntl();
  const { size, shape } = tools.brush;
  const off = tools.brushTool === null;
  return (
    <div className={styles.brush} inert={off} data-off={off}>
      <label className={styles.size} title={t({ id: "editor.brushHint" })}>
        <input
          type="range"
          min={1}
          max={MAX_BRUSH}
          step={1}
          value={size}
          aria-label={t({ id: "editor.brushSize" })}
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

const SIZE_NAMES = { 1: "small", 2: "medium", 4: "large" } as const;

/** The three brush sizes of the simple editor. */
export function BrushSizes({ tools }: { tools: PaintTools }) {
  const { formatMessage: t } = useIntl();
  const off = tools.brushTool === null;
  return (
    <div
      className={styles.sizes}
      inert={off}
      data-off={off}
      role="group"
      aria-label={t({ id: "editor.brushSize" })}
    >
      <span>
        <FormattedMessage id="editor.size" />
      </span>
      {SIMPLE_SIZES.map((size) => {
        const name = SIZE_NAMES[size];
        const title = t({ id: `editor.size.${name}` }, { width: size });
        return (
          <button
            key={size}
            className={`${ui.button} ${ui.tool}`}
            aria-pressed={tools.brush.size === size}
            aria-label={title}
            title={title}
            onClick={() => tools.setBrushSize(size)}
          >
            <i style={{ width: size * 3 + 1, height: size * 3 + 1 }} />
            <FormattedMessage id={`editor.size.${name}Short`} />
          </button>
        );
      })}
    </div>
  );
}
