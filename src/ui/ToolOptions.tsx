import { FormattedMessage } from "react-intl";

import { BrushBar } from "./BrushBar.tsx";
import { ColorPicker } from "./ColorPicker.tsx";
import styles from "./ToolOptions.module.css";
import type { PaintTools } from "./usePaintTools.ts";

/**
 * The options of the current tool: its brush, and how strong it is or else its
 * color. A mask only has the brush.
 */
export function ToolOptions({ tools }: { tools: PaintTools }) {
  const { strength, strengthTool } = tools;
  return (
    <>
      <section className={styles.section}>
        <h3 className={styles.heading}>
          <FormattedMessage id="editor.brush" />
        </h3>
        <BrushBar tools={tools} />
      </section>
      {tools.mode === "mask" ? null : strengthTool === null ||
        strength === null ? (
        <ColorPicker tools={tools} />
      ) : (
        <section className={styles.section}>
          <h3 className={styles.heading}>
            <FormattedMessage id={`editor.${strengthTool}`} />
          </h3>
          <label className={styles.slider}>
            <span>
              <FormattedMessage id="editor.strength" />
              <output>{strength}%</output>
            </span>
            <input
              type="range"
              min={5}
              max={100}
              step={5}
              value={strength}
              onChange={(e) => tools.setStrength(Number(e.target.value))}
            />
          </label>
          <p className={styles.hint}>
            <FormattedMessage id={`editor.${strengthTool}Hint`} />
          </p>
        </section>
      )}
    </>
  );
}
