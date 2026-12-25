import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPlus, faTrashCan } from "@fortawesome/sharp-solid-svg-icons";
import { useEffect, useRef } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import { MAX_FPS, MAX_FRAMES, MIN_FPS } from "../../shared/protocol.ts";
import type { AnimationContent } from "../game/animation.ts";
import type { Pixels } from "../game/paint.ts";
import { pixelsToCanvas } from "../game/pixels.ts";
import styles from "./AnimationOptions.module.css";
import ui from "./ui.module.css";

/** How fast a layer plays its frames, and the frame before for painting it. */
export function AnimationOptions({
  animation,
  onion,
  onStop,
  onFps,
  onOnion,
}: {
  /** Null while there is only one frame. */
  animation: AnimationContent | null;
  onion: boolean;
  /** Keeps the first frame. */
  onStop: () => void;
  /** `newStep` is false while the slider is dragged, which is one undo step. */
  onFps: (fps: number, newStep: boolean) => void;
  onOnion: (on: boolean) => void;
}) {
  const sliding = useRef(false);

  if (!animation) {
    return (
      <p className={styles.hint}>
        <FormattedMessage id="editor.animateHint" />
      </p>
    );
  }
  return (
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
      <label className={styles.check}>
        <input
          type="checkbox"
          checked={onion}
          onChange={(e) => onOnion(e.target.checked)}
        />
        <FormattedMessage id="editor.onion" />
      </label>
      <button
        className={`${ui.button} ${ui.tool} ${ui.danger}`}
        onClick={onStop}
      >
        <FormattedMessage id="editor.stopAnimating" />
      </button>
    </>
  );
}

/**
 * The frames of a layer under the canvas, to choose and add. Adding a second one
 * is what animates it.
 */
export function FrameStrip({
  frames,
  tileSize,
  selected,
  painted,
  onSelect,
  onAdd,
  onDelete,
}: {
  frames: Pixels[];
  tileSize: number;
  selected: number;
  /** The layer has something to animate. */
  painted: boolean;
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
        disabled={full || !painted}
        aria-label={t({ id: "editor.addFrame" })}
        title={t(
          { id: full ? "editor.framesFull" : "editor.addFrame" },
          { max: MAX_FRAMES },
        )}
      >
        <FontAwesomeIcon icon={faPlus} />
      </button>
      {frames.length > 1 ? (
        <button
          className={`${ui.button} ${ui.danger} ${styles.add}`}
          onClick={onDelete}
          aria-label={t({ id: "editor.deleteFrame" })}
          title={t({ id: "editor.deleteFrame" })}
        >
          <FontAwesomeIcon icon={faTrashCan} />
        </button>
      ) : (
        <small className={styles.hint}>
          <FormattedMessage
            id={painted ? "editor.addToAnimate" : "editor.paintLayerFirst"}
          />
        </small>
      )}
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
