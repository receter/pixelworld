import { useEffect, useRef } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import { MAX_FPS, MAX_FRAMES, MIN_FPS } from "../../shared/protocol.ts";
import type { AnimationContent } from "../game/animation.ts";
import type { Pixels } from "../game/paint.ts";
import { pixelsToCanvas } from "../game/pixels.ts";
import styles from "./AnimationOptions.module.css";
import panel from "./SidePanel.module.css";
import ui from "./ui.module.css";

/** Whether a layer is animated, how fast, and the onion skin for painting it. */
export function AnimationOptions({
  animation,
  painted,
  onion,
  onToggle,
  onFps,
  onOnion,
}: {
  animation: AnimationContent | null;
  /** The layer has something to animate. */
  painted: boolean;
  onion: boolean;
  onToggle: (on: boolean) => void;
  /** `newStep` is false while the slider is dragged, which is one undo step. */
  onFps: (fps: number, newStep: boolean) => void;
  onOnion: (on: boolean) => void;
}) {
  const sliding = useRef(false);

  return (
    <section className={panel.section}>
      <label className={panel.toggle}>
        <input
          type="checkbox"
          checked={!!animation}
          disabled={!painted}
          onChange={(e) => onToggle(e.target.checked)}
        />
        <span>
          <strong>
            <FormattedMessage id="editor.animate" />
          </strong>
          <small>
            <FormattedMessage
              id={painted ? "editor.animateHint" : "editor.animateEmpty"}
            />
          </small>
        </span>
      </label>
      {animation && (
        <>
          <label className={styles.speed}>
            <span>
              <FormattedMessage id="editor.fps" />
            </span>
            <input
              type="range"
              min={MIN_FPS}
              max={MAX_FPS}
              value={animation.fps}
              onPointerDown={() => (sliding.current = false)}
              onKeyDown={() => (sliding.current = false)}
              onChange={(e) => {
                onFps(Number(e.target.value), !sliding.current);
                sliding.current = true;
              }}
            />
            <output>
              <FormattedMessage
                id="editor.fpsValue"
                values={{ fps: animation.fps }}
              />
            </output>
          </label>
          <label className={panel.toggle}>
            <input
              type="checkbox"
              checked={onion}
              onChange={(e) => onOnion(e.target.checked)}
            />
            <span>
              <strong>
                <FormattedMessage id="editor.onion" />
              </strong>
              <small>
                <FormattedMessage id="editor.onionHint" />
              </small>
            </span>
          </label>
        </>
      )}
    </section>
  );
}

/** The frames of an animated layer under the canvas, to choose and add. */
export function FrameStrip({
  frames,
  tileSize,
  selected,
  onSelect,
  onAdd,
  onDelete,
}: {
  frames: Pixels[];
  tileSize: number;
  selected: number;
  onSelect: (index: number) => void;
  onAdd: () => void;
  onDelete: () => void;
}) {
  const { formatMessage: t } = useIntl();
  const full = frames.length >= MAX_FRAMES;

  return (
    <div
      className={styles.strip}
      role="group"
      aria-label={t({ id: "editor.frames" })}
    >
      {frames.map((pixels, index) => (
        <button
          key={index}
          className={styles.frame}
          aria-pressed={index === selected}
          onClick={() => onSelect(index)}
          title={t({ id: "editor.frame" }, { number: index + 1 })}
        >
          <FrameCanvas pixels={pixels} tileSize={tileSize} />
        </button>
      ))}
      <button
        className={`${ui.button} ${styles.add}`}
        onClick={onAdd}
        disabled={full}
        aria-label={t({ id: "editor.addFrame" })}
        title={t(
          { id: full ? "editor.framesFull" : "editor.addFrame" },
          { max: MAX_FRAMES },
        )}
      >
        +
      </button>
      <span className={ui.spacer} />
      <button
        className={`${ui.button} ${ui.tool}`}
        onClick={onDelete}
        disabled={frames.length < 2}
      >
        <FormattedMessage id="editor.deleteFrame" />
      </button>
    </div>
  );
}

function FrameCanvas({
  pixels,
  tileSize,
}: {
  pixels: Pixels;
  tileSize: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    pixelsToCanvas(pixels, tileSize, ref.current!);
  }, [pixels, tileSize]);
  return <canvas ref={ref} className={styles.picture} />;
}
