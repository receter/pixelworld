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
import {
  type PointerEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { FormattedMessage, useIntl } from "react-intl";

import { isTyping } from "../game/dom.ts";
import {
  type Allowed,
  brushPixels,
  drawLine,
  floodFill,
  isInside,
  type Pixels,
  type Point,
  regionBetween,
} from "../game/paint.ts";
import type { Rgba } from "../game/pixels.ts";
import { BrushBar } from "./BrushBar.tsx";
import { drawFrame, drawGrid, drawGuide, drawOutline } from "./canvasMarks.ts";
import styles from "./PaintCanvas.module.css";
import { SelectionBar } from "./SelectionBar.tsx";
import ui from "./ui.module.css";
import type { History } from "./useHistory.ts";
import type { PaintTools, Tool } from "./usePaintTools.ts";
import { useSelection } from "./useSelection.ts";

const ICONS: Record<Tool, IconDefinition> = {
  pencil: faPencil,
  eraser: faEraser,
  fill: faFillDrip,
  darken: faMoon,
  lighten: faSun,
  picker: faEyeDropper,
  select: faSquareDashed,
};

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
  /** What is painted, e.g. a layer: something cut out only goes back there. */
  target?: string;
  /** A row to mark with a dashed line, in pixels from the top. */
  guide?: number | null;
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
  target = "",
  guide = null,
  history,
}: Props) {
  const { formatMessage: t } = useIntl();
  const { tool } = tools;
  const [hover, setHover] = useState<Point | null>(null);
  /** The stroke being painted: where it is, and the pixels it has changed. */
  const stroke = useRef<{
    at: Point;
    done: Set<number>;
    allowed?: Allowed;
  } | null>(null);
  /** Dragging out a selection, or moving what is selected or pasted. */
  const drag = useRef<
    | { kind: "select"; from: Point; moved: boolean }
    | { kind: "move"; from: Point; start: Point }
    | null
  >(null);
  const selecting = useSelection({
    tileSize,
    mode: tools.mode,
    target,
    getPixels,
    onPaint,
  });
  const { selection, floating } = selecting;

  const { size: brushSize, shape: brushShape } = tools.brush;
  const brush = () => brushPixels(brushSize, brushShape);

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

  const onTileAt = ({ x, y }: Point) => ({
    x: Math.min(tileSize - 1, Math.max(0, x)),
    y: Math.min(tileSize - 1, Math.max(0, y)),
  });

  const startMoving = (
    event: PointerEvent<HTMLCanvasElement>,
    from: Point,
    start: Point,
  ) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { kind: "move", from, start: { x: start.x, y: start.y } };
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    const { point, onTile } = pointAt(event);
    event.preventDefault();
    // Something being moved: dragging it moves it, a click elsewhere places it.
    if (event.button === 0 && floating) {
      if (isInside(point, floating)) startMoving(event, point, floating);
      else selecting.place();
      return;
    }
    const withTool = event.button === 0 && tool === "picker";
    if (event.button === 2 || event.altKey || withTool) {
      if (tools.mode === "mask") return;
      const color = colorAt(point);
      if (color) tools.pickColor(color);
      if (withTool) tools.setTool("pencil");
      return;
    }
    if (event.button !== 0) return;
    if (tool === "select") {
      const lifted = selection && isInside(point, selection);
      const picked = lifted && selecting.pickUp();
      if (picked) {
        startMoving(event, point, picked);
        return;
      }
      event.currentTarget.setPointerCapture(event.pointerId);
      const from = onTileAt(point);
      drag.current = { kind: "select", from, moved: false };
      selecting.select(regionBetween(from, from));
      return;
    }
    if (!onTile) return;
    // These only change what is there.
    if (blank && tools.strengthTool) return;
    const allowed = selecting.allowedFrom(point);
    tools.rememberColor();
    const before = getPixels();
    if (tool === "fill") {
      const pixels = floodFill(before, point, tools.paint, allowed);
      if (pixels !== before || blank) onPaint(pixels, true);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const done = new Set<number>();
    stroke.current = { at: point, done, allowed };
    onPaint(
      drawLine(before, point, point, brush(), tools.change, done, allowed),
      true,
    );
  };

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const { point, onTile } = pointAt(event);
    const current = stroke.current;
    const next = onTile || !current ? point : null;
    setHover((prev) =>
      prev?.x === next?.x && prev?.y === next?.y ? prev : next,
    );
    const dragging = drag.current;
    if (dragging?.kind === "move") {
      selecting.moveTo(
        dragging.start.x + point.x - dragging.from.x,
        dragging.start.y + point.y - dragging.from.y,
      );
    } else if (dragging?.kind === "select") {
      const to = onTileAt(point);
      if (to.x !== dragging.from.x || to.y !== dragging.from.y) {
        dragging.moved = true;
      }
      selecting.select(regionBetween(dragging.from, to));
    }
    if (!current) return;
    const { at, done, allowed } = current;
    if (at.x === point.x && at.y === point.y) return;
    current.at = point;
    // The whole stroke is one undo step, made by its first pixel.
    onPaint(
      drawLine(getPixels(), at, point, brush(), tools.change, done, allowed),
      false,
    );
  };

  const endStroke = () => {
    stroke.current = null;
    // A click without dragging selects nothing.
    if (drag.current?.kind === "select" && !drag.current.moved) {
      selecting.select(null);
    }
    drag.current = null;
  };

  // Keyboard shortcuts
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (isTyping(event.target) || selecting.handleKey(event)) return;
    const mod = event.ctrlKey || event.metaKey;
    // By the character, because some layouts need AltGr (Ctrl+Alt) for it.
    if (event.key === "[" || event.key === "]") {
      event.preventDefault();
      tools.setBrushSize(tools.brush.size + (event.key === "]" ? 1 : -1));
    } else if (mod && event.code === "KeyZ") {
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

  // Drawing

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

    // The pixels, in a buffer of one canvas pixel each.
    const buffer = document.createElement("canvas");
    buffer.width = pixels;
    buffer.height = pixels;
    const content = buffer.getContext("2d")!;
    drawContent(content);
    if (floating) {
      // Dimmed where it is off the tile and won't be placed.
      const { x, y } = floating;
      content.save();
      content.beginPath();
      content.rect(0, 0, pixels, pixels);
      content.rect(1, 1, tileSize, tileSize);
      content.clip("evenodd");
      content.globalAlpha = 0.35;
      content.drawImage(floating.canvas, x + 1, y + 1);
      content.restore();
      content.save();
      content.beginPath();
      content.rect(1, 1, tileSize, tileSize);
      content.clip();
      content.drawImage(floating.canvas, x + 1, y + 1);
      content.restore();
    }

    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(buffer, 0, 0, size, size);

    // Marks over them, at screen resolution.
    const step = size / pixels;
    const line = Math.max(1, Math.round(dpr));
    drawGrid(ctx, step, tileSize, cellSize);
    if (guide !== null) drawGuide(ctx, step, tileSize, guide, line);
    const framed = floating ?? selection;
    if (framed) drawFrame(ctx, step, framed, line);
    if (hover && !floating && tool !== "select") {
      // What the brush would cover; on the border just the pixel.
      const onTile = borderSide(hover, tileSize) === null;
      const covered = onTile
        ? brushPixels(brushSize, brushShape)
        : [{ x: 0, y: 0 }];
      drawOutline(ctx, step, hover, covered, line);
    }
  }, [
    version,
    hover,
    tileSize,
    cellSize,
    brushSize,
    brushShape,
    guide,
    selection,
    floating,
    tool,
  ]);

  const hoveredSide = hover && borderSide(hover, tileSize);
  const movable = floating ?? (tool === "select" ? selection : null);
  const gridPx = (tileSize + 2) * cellSize;

  return (
    <>
      <div className={ui.toolbar}>
        {tools.tools.map(({ id, key }) => (
          <button
            key={id}
            className={`${ui.button} ${ui.tool} ${styles.toolIcon}`}
            aria-pressed={tool === id}
            onClick={() => tools.setTool(id)}
            aria-label={t({ id: `editor.${id}` })}
            title={`${t({ id: `editor.${id}` })} (${key})`}
          >
            <FontAwesomeIcon icon={ICONS[id]} />
          </button>
        ))}
        <span className={ui.spacer} />
        <button
          className={`${ui.button} ${ui.tool}`}
          onClick={history.undo}
          disabled={!history.canUndo}
          title={t({ id: "editor.undoHint" })}
        >
          <FormattedMessage id="editor.undo" />
        </button>
        <button
          className={`${ui.button} ${ui.tool}`}
          onClick={history.redo}
          disabled={!history.canRedo}
          title={t({ id: "editor.redoHint" })}
        >
          <FormattedMessage id="editor.redo" />
        </button>
      </div>
      <BrushBar tools={tools} />
      <div className={styles.gridFrame}>
        <canvas
          ref={gridRef}
          className={styles.grid}
          style={{ width: gridPx, height: gridPx }}
          data-tool={
            movable && hover && isInside(hover, movable)
              ? "move"
              : hoveredSide && tool !== "picker"
                ? "none"
                : tool
          }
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
      <SelectionBar selection={selecting} tileSize={tileSize} />
    </>
  );
}
