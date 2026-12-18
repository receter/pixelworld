import {
  type PointerEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { FormattedMessage, useIntl } from "react-intl";

import { isTyping } from "../game/dom.ts";
import { drawLine, floodFill, type Pixels, type Point } from "../game/paint.ts";
import type { Rgba } from "../game/pixels.ts";
import styles from "./PaintCanvas.module.css";
import ui from "./ui.module.css";
import type { History } from "./useHistory.ts";
import type { PaintTools } from "./usePaintTools.ts";

type Side = "top" | "right" | "bottom" | "left";

/** The side of the border a pixel is on, or null when it is on the tile. */
function borderSide({ x, y }: Point, tileSize: number): Side | null {
  if (y < 0) return "top";
  if (y >= tileSize) return "bottom";
  if (x < 0) return "left";
  if (x >= tileSize) return "right";
  return null;
}

/** The border in reading order around the tile; corners belong to two sides. */
const BORDER_PARTS: Side[][] = [
  ["top", "left"],
  ["top"],
  ["top", "right"],
  ["left"],
  [], // the tile itself
  ["right"],
  ["bottom", "left"],
  ["bottom"],
  ["bottom", "right"],
];

interface Props {
  tools: PaintTools;
  /** Width and height of what is painted, in pixels. */
  tileSize: number;
  /** Size of one pixel on the screen. */
  cellSize: number;
  /** Nothing has been painted yet. */
  blank: boolean;
  /** Read when painting: a stroke can be faster than React renders. */
  getPixels: () => Pixels;
  /** `newStep` is false for everything that belongs to the previous undo step. */
  onPaint: (pixels: Pixels, newStep: boolean) => void;
  /** The color to pick at a point, which can be on the border. */
  colorAt: (point: Point) => Rgba | null;
  /** Draws the pixels starting at 1, 1 and the border around them. */
  draw: (ctx: CanvasRenderingContext2D) => void;
  /** Draws again when this changes. */
  version: string;
  history: History;
}

/** A large grid to paint on, with a one pixel border around it, and its tools. */
export function PaintCanvas({
  tools,
  tileSize,
  cellSize,
  blank,
  getPixels,
  onPaint,
  colorAt,
  draw,
  version,
  history,
}: Props) {
  const { formatMessage: t } = useIntl();
  const { tool } = tools;
  const [hover, setHover] = useState<Point | null>(null);
  /** The stroke being painted: where it is, and the pixels it has changed. */
  const stroke = useRef<{ at: Point; done: Set<number> } | null>(null);

  /** The pixel under the pointer. The border around the tile is at -1 and tileSize. */
  const pointAt = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const pixels = tileSize + 2;
    const point = {
      x: Math.floor(((event.clientX - rect.left) / rect.width) * pixels) - 1,
      y: Math.floor(((event.clientY - rect.top) / rect.height) * pixels) - 1,
    };
    return { point, onTile: borderSide(point, tileSize) === null };
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    const { point, onTile } = pointAt(event);
    event.preventDefault();
    const withTool = event.button === 0 && tool === "picker";
    if (event.button === 2 || event.altKey || withTool) {
      if (tools.mode === "mask") return;
      const color = colorAt(point);
      if (color) tools.pickColor(color);
      if (withTool) tools.setTool("pencil");
      return;
    }
    if (event.button !== 0 || !onTile) return;
    // These only change what is there.
    if (blank && tools.strengthTool) return;
    tools.rememberColor();
    const before = getPixels();
    if (tool === "fill") {
      const pixels = floodFill(before, point, tools.paint);
      if (pixels !== before || blank) onPaint(pixels, true);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const done = new Set<number>();
    stroke.current = { at: point, done };
    onPaint(drawLine(before, point, point, tools.change, done), true);
  };

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const { point, onTile } = pointAt(event);
    const current = stroke.current;
    const next = onTile || !current ? point : null;
    setHover((prev) =>
      prev?.x === next?.x && prev?.y === next?.y ? prev : next,
    );
    if (!current) return;
    const { at, done } = current;
    if (at.x === point.x && at.y === point.y) return;
    current.at = point;
    // The whole stroke is one undo step, made by its first pixel.
    onPaint(drawLine(getPixels(), at, point, tools.change, done), false);
  };

  const endStroke = () => {
    stroke.current = null;
  };

  // Keyboard shortcuts
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (isTyping(event.target)) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.code === "KeyZ") {
      event.preventDefault();
      if (event.shiftKey) history.redo();
      else history.undo();
    } else if (mod && event.code === "KeyY") {
      event.preventDefault();
      history.redo();
    } else if (!mod && !event.altKey) {
      const shortcut = tools.tools.find(
        ({ key }) => `Key${key}` === event.code,
      );
      if (shortcut) tools.setTool(shortcut.id);
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const drawContent = useEffectEvent(draw);
  const gridRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = gridRef.current!;
    const dpr = window.devicePixelRatio || 1;
    const pixels = tileSize + 2;
    const size = Math.round(pixels * cellSize * dpr);
    if (canvas.width !== size) {
      canvas.width = size;
      canvas.height = size;
    }

    const buffer = document.createElement("canvas");
    buffer.width = pixels;
    buffer.height = pixels;
    drawContent(buffer.getContext("2d")!);

    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(buffer, 0, 0, size, size);

    const step = size / pixels;
    const lines = (from: number, to: number, every: number, style: string) => {
      const start = Math.round(from * step);
      const end = Math.round(to * step);
      ctx.beginPath();
      for (let i = from; i <= to; i += every) {
        const v = Math.round(i * step) + 0.5;
        ctx.moveTo(v, start);
        ctx.lineTo(v, end);
        ctx.moveTo(start, v);
        ctx.lineTo(end, v);
      }
      ctx.strokeStyle = style;
      ctx.lineWidth = 1;
      ctx.stroke();
    };
    if (cellSize >= 6) lines(0, pixels, 1, "rgba(255,255,255,0.07)");
    lines(1, tileSize + 1, 8, "rgba(255,255,255,0.2)");

    if (hover) {
      const x = Math.round((hover.x + 1) * step);
      const y = Math.round((hover.y + 1) * step);
      const s = Math.round(step);
      ctx.lineWidth = Math.max(1, Math.round(dpr));
      ctx.strokeStyle = "#000";
      ctx.strokeRect(x + 0.5, y + 0.5, s - 1, s - 1);
      ctx.strokeStyle = "#fff";
      ctx.strokeRect(x + 1.5, y + 1.5, s - 3, s - 3);
    }
  }, [version, hover, tileSize, cellSize]);

  const hoveredSide = hover && borderSide(hover, tileSize);
  const gridPx = (tileSize + 2) * cellSize;

  return (
    <>
      <div className={ui.toolbar}>
        {tools.tools.map(({ id, key }) => (
          <button
            key={id}
            className={`${ui.button} ${ui.tool}`}
            aria-pressed={tool === id}
            onClick={() => tools.setTool(id)}
            title={`${t({ id: `editor.${id}` })} (${key})`}
          >
            <FormattedMessage id={`editor.${id}`} />
          </button>
        ))}
        <span className={ui.spacer} />
        <button
          className={`${ui.button} ${ui.tool}`}
          onClick={history.undo}
          disabled={!history.canUndo}
          aria-label={t({ id: "editor.undo" })}
          title={t({ id: "editor.undoHint" })}
        >
          ↶
        </button>
        <button
          className={`${ui.button} ${ui.tool}`}
          onClick={history.redo}
          disabled={!history.canRedo}
          aria-label={t({ id: "editor.redo" })}
          title={t({ id: "editor.redoHint" })}
        >
          ↷
        </button>
      </div>
      <div className={styles.gridFrame}>
        <canvas
          ref={gridRef}
          className={styles.grid}
          style={{ width: gridPx, height: gridPx }}
          data-tool={hoveredSide && tool !== "picker" ? "none" : tool}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endStroke}
          onPointerCancel={endStroke}
          onPointerLeave={() => setHover(null)}
          onContextMenu={(e) => e.preventDefault()}
        />
        <div
          className={styles.borderDim}
          style={{
            gridTemplate: `${cellSize}px 1fr ${cellSize}px / ${cellSize}px 1fr ${cellSize}px`,
          }}
          aria-hidden
        >
          {BORDER_PARTS.map((sides) => (
            <span
              key={sides.join()}
              data-dim={
                sides.length > 0 &&
                !(hoveredSide && sides.includes(hoveredSide))
              }
            />
          ))}
        </div>
      </div>
    </>
  );
}
