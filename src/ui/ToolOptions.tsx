import { FormattedMessage } from "react-intl";

import { ColorPicker } from "./ColorPicker.tsx";
import styles from "./ToolOptions.module.css";
import type { PaintTools } from "./usePaintTools.ts";

/** The options of the current tool: how strong it is, or else its color. */
export function ToolOptions({ tools }: { tools: PaintTools }) {
  const { strength, strengthTool } = tools;
  return (
    <>
      {strengthTool === null || strength === null ? (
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
