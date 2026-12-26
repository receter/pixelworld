import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faRotateLeft,
  faRotateRight,
} from "@fortawesome/sharp-solid-svg-icons";
import {
  type PointerEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { FormattedMessage, useIntl } from "react-intl";

import { isTyping } from "../game/dom.ts";
import {
  type Allowed,
  brushPixels,
  differAt,
  drawLine,
  drawThinLine,
  fillLine,
  floodFill,
  isInside,
  type Pixels,
  type Point,
  regionBetween,
  type Trail,
} from "../game/paint.ts";
import type { Rgba } from "../game/pixels.ts";
import { drawFrame, drawGrid, drawGuide, drawOutline } from "./canvasMarks.ts";
import styles from "./PaintCanvas.module.css";
import { SelectionBar } from "./SelectionBar.tsx";
import ui from "./ui.module.css";
import type { History } from "./useHistory.ts";
import type { PaintTools } from "./usePaintTools.ts";
import { type OnPaint, useSelection } from "./useSelection.ts";

/** Wheel deltas in pixels, see onWheel. */
const WHEEL_LINE = 20;
const WHEEL_PAGE = 400;
/** How far to turn for one size step: a mouse wheel's notch is more. */
const WHEEL_STEP = 50;
const WHEEL_MIN_INTERVAL = 70;
/** A pause this long (ms) starts a new turn of the wheel. */
const WHEEL_GESTURE_GAP = 250;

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

export interface PaintCanvasHandle {
  /** Places what is pasted or picked up, before the canvas goes away. */
  place: () => void;
}

interface Props {
  ref?: Ref<PaintCanvasHandle>;
  tools: PaintTools;
  /** Width and height of what is painted, in pixels. */
  tileSize: number;
  /** Size of one pixel on the screen. */
  cellSize: number;
  /** Nothing has been painted yet. */
  blank: boolean;
  /** Read when painting: a stroke can be faster than React renders. */
  getPixels: () => Pixels;
  /** Other pictures that are painted with it, such as all frames at once. */
  getOthers?: () => Pixels[];
  onPaint: OnPaint;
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
  /** Shown over the canvas, without taking clicks from it. */
  children?: ReactNode;
}

/** A large grid to paint on, with a one pixel border around it, and undo under it. */
export function PaintCanvas({
  ref,
  tools,
  tileSize,
  cellSize,
  blank,
  getPixels,
  getOthers,
  onPaint,
  colorAt,
  draw,
  version,
  target = "",
  guide = null,
  history,
  children,
}: Props) {
  const { formatMessage: t } = useIntl();
  const { tool } = tools;
  const [hover, setHover] = useState<Point | null>(null);
  /** The stroke being painted: where it is, and the pixels it has covered. */
  const stroke = useRef<{
    at: Point;
    touched: Set<number>;
    allowed?: Allowed;
    /** The way of the thin pencil, empty while it has another size. */
    trail: Trail;
    /** The color it took from the border it started on, instead of the chosen. */
    color?: Rgba;
    /** Dragging the fill tool. */
    fill: boolean;
    /** Whether it has made its undo step, with the first change. */
    stepped: boolean;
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
  useImperativeHandle(ref, () => ({ place: selecting.place }));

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

  /** Whether a fill makes a difference, also where it isn't shown. */
  const changes = (before: Pixels, after: Pixels, touched: Set<number>) =>
    after !== before ||
    !!getOthers?.().some((other) => differAt(other, after, touched));

  /**
   * The color of a stroke started on this pixel of the border: it goes on in
   * the color the neighboring tile has there. Null where none can start.
   */
  const borderColor = (point: Point) =>
    tool === "pencil" && tools.mode !== "mask" ? colorAt(point) : null;

  /** Continues the stroke with the brush. */
  const paintLine = (from: Point, to: Point) => {
    const current = stroke.current;
    if (!current) return;
    const { touched, allowed, trail, color } = current;
    const before = getPixels();
    const change = color && tool === "pencil" ? () => color : tools.change;
    // The whole stroke is one undo step, made by its first pixel. One from the
    // border may not have reached the tile yet.
    const paint = (pixels: Pixels, restored?: ReadonlySet<number>) => {
      if (!touched.size && !restored?.size) return;
      if (!current.stepped) tools.rememberColor(color);
      onPaint(pixels, !current.stepped, touched, restored);
      current.stepped = true;
    };
    // A solid area is better without gaps, so a mask keeps its corners.
    if (tool === "pencil" && tools.mode !== "mask" && brushSize === 1) {
      const restored = new Set<number>();
      const pixels = drawThinLine(
        before,
        from,
        to,
        change,
        touched,
        trail,
        restored,
        allowed,
      );
      paint(pixels, restored);
      return;
    }
    // The size can change while painting.
    current.trail = [];
    paint(drawLine(before, from, to, brush(), change, touched, allowed));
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
    if (!onTile) {
      const color = borderColor(point);
      if (!color) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      stroke.current = {
        at: point,
        touched: new Set(),
        allowed: selecting.allowedFrom(point),
        trail: [{ ...point, old: null }],
        color: [color[0], color[1], color[2], 255],
        fill: false,
        stepped: false,
      };
      return;
    }
    // These only change what is there.
    if (blank && tools.strengthTool) return;
    const allowed = selecting.allowedFrom(point);
    const touched = new Set<number>();
    if (tool === "fill") {
      tools.rememberColor();
      const before = getPixels();
      event.currentTarget.setPointerCapture(event.pointerId);
      const pixels = floodFill(before, point, tools.paint, touched, allowed);
      const stepped = blank || changes(before, pixels, touched);
      if (stepped) onPaint(pixels, true, touched);
      // Dragging on fills every area it crosses, in the same undo step.
      stroke.current = {
        at: point,
        touched,
        allowed,
        trail: [],
        fill: true,
        stepped,
      };
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    stroke.current = {
      at: point,
      touched,
      allowed,
      trail: [],
      fill: false,
      stepped: false,
    };
    paintLine(point, point);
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
    const { at, touched, allowed, fill } = current;
    if (at.x === point.x && at.y === point.y) return;
    current.at = point;
    if (fill) {
      const before = getPixels();
      const pixels = fillLine(before, at, point, tools.paint, touched, allowed);
      if (!changes(before, pixels, touched)) return;
      onPaint(pixels, !current.stepped, touched);
      current.stepped = true;
      return;
    }
    paintLine(at, point);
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
      tools.stepBrushSize(event.key === "]" ? 1 : -1);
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

  // The wheel over the canvas changes the brush size: one step per notch of
  // a mouse wheel; the many small deltas of a trackpad add up to a step.
  const wheel = useRef({ sum: 0, lastEvent: 0, lastStep: 0 });
  const onWheel = useEffectEvent((event: WheelEvent) => {
    // Pinching, sideways swipes and tools without a size are left alone, so
    // the panel still scrolls.
    if (!tools.brushTool || event.ctrlKey || event.metaKey) return;
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY) || !event.deltaY) {
      return;
    }
    event.preventDefault();
    const unit =
      event.deltaMode === 1
        ? WHEEL_LINE
        : event.deltaMode === 2
          ? WHEEL_PAGE
          : 1;
    const delta = event.deltaY * unit;
    const state = wheel.current;
    const pause = event.timeStamp - state.lastEvent > WHEEL_GESTURE_GAP;
    if (pause || Math.sign(delta) !== Math.sign(state.sum)) state.sum = 0;
    state.lastEvent = event.timeStamp;
    state.sum += delta;
    if (Math.abs(state.sum) < WHEEL_STEP) return;
    if (event.timeStamp - state.lastStep < WHEEL_MIN_INTERVAL) return;
    state.lastStep = event.timeStamp;
    // What is left over is dropped, so a trackpad's momentum adds no steps.
    state.sum = 0;
    tools.stepBrushSize(delta < 0 ? 1 : -1);
  });

  // Drawing

  const drawContent = useEffectEvent(draw);
  const gridRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    // Not React's onWheel, which can't keep the panel from scrolling.
    const canvas = gridRef.current!;
    const listener = (event: WheelEvent) => onWheel(event);
    canvas.addEventListener("wheel", listener, { passive: false });
    return () => canvas.removeEventListener("wheel", listener);
  }, []);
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
  const fromBorder = !!hoveredSide && !floating && !!borderColor(hover);
  const movable = floating ?? (tool === "select" ? selection : null);
  const gridPx = (tileSize + 2) * cellSize;

  return (
    <>
      <div className={styles.gridFrame}>
        <canvas
          ref={gridRef}
          className={styles.grid}
          style={{ width: gridPx, height: gridPx }}
          data-tool={
            movable && hover && isInside(hover, movable)
              ? "move"
              : hoveredSide && tool !== "picker" && !fromBorder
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
        {children}
      </div>
      <div className={styles.history}>
        <button
          className={`${ui.button} ${ui.tool}`}
          onClick={history.undo}
          disabled={!history.canUndo}
          title={t({ id: "editor.undoHint" })}
        >
          <FontAwesomeIcon icon={faRotateLeft} />
          <FormattedMessage id="editor.undo" />
        </button>
        <button
          className={`${ui.button} ${ui.tool}`}
          onClick={history.redo}
          disabled={!history.canRedo}
          title={t({ id: "editor.redoHint" })}
        >
          <FontAwesomeIcon icon={faRotateRight} />
          <FormattedMessage id="editor.redo" />
        </button>
        {tools.mode !== "mask" && (
          <small title={t({ id: "editor.pickHint" })}>
            <FormattedMessage
              id={fromBorder ? "editor.borderShort" : "editor.pickShort"}
            />
          </small>
        )}
      </div>
      <SelectionBar selection={selecting} tileSize={tileSize} />
    </>
  );
}
