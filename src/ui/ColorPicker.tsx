import { FormattedMessage, useIntl } from "react-intl";

import styles from "./ColorPicker.module.css";
import type { PaintTools } from "./usePaintTools.ts";

// A palette for overworld tiles: neutrals, greens, earth, water and accents.
const PALETTE = [
  "#000000",
  "#222034",
  "#45444f",
  "#6b6a78",
  "#9a99a6",
  "#c7c6cf",
  "#eeeef2",
  "#ffffff",
  "#1e3d1a",
  "#2f6b2a",
  "#4b9626",
  "#6abe30",
  "#8fd652",
  "#b9ec7a",
  "#0f5c4d",
  "#2a8a6e",
  "#3b2416",
  "#5e3a22",
  "#8a5a34",
  "#b8834f",
  "#d9b27c",
  "#f0d9a8",
  "#6b3f8f",
  "#c54b8c",
  "#14325c",
  "#2361a8",
  "#3d9be0",
  "#7ccdf2",
  "#c6f0ff",
  "#b02e3c",
  "#e0603a",
  "#f6c445",
];

export function ColorPicker({ tools }: { tools: PaintTools }) {
  const { formatMessage: t } = useIntl();
  const { color, opacity, recent, transparency, chooseColor } = tools;
  const shownOpacity = transparency ? opacity : 100;

  return (
    <section className={styles.section}>
      <h3 className={styles.heading}>
        <FormattedMessage id="editor.color" />
      </h3>
      <div className={styles.current}>
        <label
          className={styles.currentSwatch}
          title={t({ id: "editor.anyColor" })}
        >
          <span style={{ background: color, opacity: shownOpacity / 100 }} />
          <input
            type="color"
            value={color}
            onChange={(e) => chooseColor(e.target.value)}
            className={styles.colorInput}
            aria-label={t({ id: "editor.customColor" })}
          />
        </label>
        <code>{color}</code>
      </div>
      {transparency && (
        <label className={styles.opacity}>
          <span>
            <FormattedMessage id="editor.opacity" />
            <output>{opacity}%</output>
          </span>
          <input
            type="range"
            min={5}
            max={100}
            step={5}
            value={opacity}
            onChange={(e) => tools.setOpacity(Number(e.target.value))}
          />
        </label>
      )}
      <Swatches colors={PALETTE} current={color} onPick={chooseColor} />
      {recent.length > 0 && (
        <>
          <h4 className={styles.subheading}>
            <FormattedMessage id="editor.recent" />
          </h4>
          <Swatches colors={recent} current={color} onPick={chooseColor} />
        </>
      )}
    </section>
  );
}

function Swatches({
  colors,
  current,
  onPick,
}: {
  colors: string[];
  current: string;
  onPick: (color: string) => void;
}) {
  return (
    <div className={styles.palette}>
      {colors.map((color) => (
        <button
          key={color}
          className={styles.swatch}
          style={{ background: color }}
          aria-label={color}
          aria-pressed={color === current}
          title={color}
          onClick={() => onPick(color)}
        />
      ))}
    </div>
  );
}
