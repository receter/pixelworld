import { useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import styles from "./SelectionBar.module.css";
import ui from "./ui.module.css";
import { type Floating, scaleRange, type Selection } from "./useSelection.ts";

/** Steps of the scale slider, which is logarithmic. */
const SLIDER_STEPS = 1000;

/**
 * Under the canvas: what is selected and what can be done with it, or how to
 * move, scale and place something pasted.
 */
export function SelectionBar({
  selection: tools,
  tileSize,
}: {
  selection: Selection;
  tileSize: number;
}) {
  const { floating, selection, copied, canDelete } = tools;
  const copiedMessage = copied && (
    <FormattedMessage
      id={copied.here ? "editor.copiedHere" : "editor.copied"}
      values={copied}
    />
  );

  if (floating) {
    return (
      <div className={styles.bar}>
        <p>
          <FormattedMessage id="editor.pasteHint" />
        </p>
        <Scale
          floating={floating}
          tileSize={tileSize}
          onChange={tools.setScale}
        />
        <div className={styles.actions}>
          <button className={`${ui.button} ${ui.tool}`} onClick={tools.place}>
            <FormattedMessage id="editor.place" />
          </button>
          <button className={`${ui.button} ${ui.tool}`} onClick={tools.cancel}>
            <FormattedMessage id="editor.cancelPaste" />
          </button>
        </div>
      </div>
    );
  }

  if (selection) {
    return (
      <div className={styles.bar}>
        <p role="status">
          {copiedMessage || (
            <FormattedMessage id="editor.selected" values={selection} />
          )}
        </p>
        <div className={styles.actions}>
          <button
            className={`${ui.button} ${ui.tool}`}
            onClick={tools.copy}
            title="Ctrl+C"
          >
            <FormattedMessage id="editor.copy" />
          </button>
          {canDelete && (
            <button
              className={`${ui.button} ${ui.tool} ${ui.danger}`}
              onClick={tools.deleteSelected}
              title="Delete"
            >
              <FormattedMessage id="editor.deleteSelection" />
            </button>
          )}
          <button
            className={`${ui.button} ${ui.tool}`}
            onClick={() => tools.select(null)}
            title="Esc"
          >
            <FormattedMessage id="editor.deselect" />
          </button>
        </div>
      </div>
    );
  }

  return (
    copiedMessage && (
      <p className={styles.status} role="status">
        {copiedMessage}
      </p>
    )
  );
}

/** A slider from one pixel to a few tiles, and the same in percent. */
function Scale({
  floating,
  tileSize,
  onChange,
}: {
  floating: Floating;
  tileSize: number;
  onChange: (scale: number) => void;
}) {
  const { formatMessage: t } = useIntl();
  const { min, max } = scaleRange(floating.original, tileSize);
  const range = Math.log(max / min);
  const toSlider = (scale: number) =>
    range > 0 ? Math.round((SLIDER_STEPS * Math.log(scale / min)) / range) : 0;
  const fromSlider = (value: number) =>
    min * Math.exp((range * value) / SLIDER_STEPS);
  const percent = floating.scale * 100;
  const shown = String(
    percent < 10 ? Math.round(percent * 10) / 10 : Math.round(percent),
  );
  /** What is being typed, which can be unfinished. */
  const [typed, setTyped] = useState<string | null>(null);

  return (
    <div className={styles.scale}>
      <label htmlFor="paste-scale">
        <FormattedMessage id="editor.scale" />
      </label>
      <input
        id="paste-scale"
        type="range"
        min={0}
        max={SLIDER_STEPS}
        value={toSlider(floating.scale)}
        disabled={range <= 0}
        onChange={(e) => onChange(fromSlider(Number(e.target.value)))}
      />
      <input
        className={`${ui.input} ${styles.percent}`}
        type="number"
        min={Math.ceil(min * 1000) / 10}
        max={Math.floor(max * 1000) / 10}
        step="any"
        value={typed ?? shown}
        aria-label={t({ id: "editor.scalePercent" })}
        onChange={(e) => {
          setTyped(e.target.value);
          const value = Number(e.target.value);
          if (value > 0) onChange(value / 100);
        }}
        onBlur={() => setTyped(null)}
      />
      <span>%</span>
    </div>
  );
}
