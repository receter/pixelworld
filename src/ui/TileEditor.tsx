import {
  type FormEvent,
  type PointerEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FormattedMessage, useIntl } from "react-intl";

import {
  type Interaction,
  isOrigin,
  type LibraryItem,
  MAX_INTERACTION_TEXT,
  MAX_LIBRARY_NAME,
} from "../../shared/protocol.ts";
import { isTyping } from "../game/dom.ts";
import type { Cell, GameClient, TileContent } from "../game/GameClient.ts";
import { colorAt, drawLine, floodFill, type Point } from "../game/paint.ts";
import {
  blankPixels,
  decodePixels,
  hexToRgb,
  pixelsToCanvas,
  rgbToHex,
} from "../game/pixels.ts";
import styles from "./TileEditor.module.css";
import ui from "./ui.module.css";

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

const COLOR_KEY = "pixelworld.color";
const RECENT_KEY = "pixelworld.recentColors";
const UNDO_LIMIT = 100;

type Tool = "pencil" | "fill" | "picker";

const TOOLS: { id: Tool; key: string }[] = [
  { id: "pencil", key: "B" },
  { id: "fill", key: "G" },
  { id: "picker", key: "I" },
];

// Every edit goes straight into the world, so undo steps are whole cells.
interface History {
  past: TileContent[];
  future: TileContent[];
}

const NO_HISTORY: History = { past: [], future: [] };

// Helpers

/** Fills the canvas with the cell and its neighbors, the cell starting at `offset`. */
function drawSurroundings(
  ctx: CanvasRenderingContext2D,
  client: GameClient,
  cell: Cell,
  offset: number,
) {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const size = client.tileSize;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const tile = client.getTile(cell.x + dx, cell.y + dy);
      if (!tile) continue;
      ctx.drawImage(tile.canvas, offset + dx * size, offset + dy * size);
    }
  }
}

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

function isOnTile({ x, y }: Point, tileSize: number) {
  return x >= 0 && y >= 0 && x < tileSize && y < tileSize;
}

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

/** Editor pixel size: as large as fits the window, between 4 and 14 screen px. */
function useCellSize(tileSize: number) {
  const [size, setSize] = useState(() => cellSizeFor(tileSize));
  useEffect(() => {
    const onResize = () => setSize(cellSizeFor(tileSize));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [tileSize]);
  return size;
}

function cellSizeFor(tileSize: number) {
  const room = Math.min(window.innerHeight - 380, window.innerWidth - 480, 448);
  // Two more than the tile, for the border of neighboring pixels.
  return Math.max(4, Math.min(14, Math.floor(room / (tileSize + 2))));
}

// The editor

interface Props {
  client: GameClient;
  cell: Cell;
  tileSize: number;
  tilesVersion: number;
  selectedChanges: number;
  library: LibraryItem[];
}

export function TileEditor({
  client,
  cell,
  tileSize,
  tilesVersion,
  selectedChanges,
  library,
}: Props) {
  const origin = isOrigin(cell.x, cell.y);
  // The world is the only copy of the tile; there is no separate draft.
  const tile = client.getTile(cell.x, cell.y);
  // An empty cell isn't walkable, but usually should be once it is painted.
  const [newTileWalkable, setNewTileWalkable] = useState(true);
  const walkable = origin || (tile?.walkable ?? newTileWalkable);
  const interaction = tile?.interaction ?? null;
  const { formatMessage: t } = useIntl();
  const [history, setHistory] = useState(NO_HISTORY);
  const [tool, setTool] = useState<Tool>("pencil");
  const [color, setColor] = useState(() => readJson(COLOR_KEY, "#6abe30"));
  const [recent, setRecent] = useState<string[]>(() =>
    readJson(RECENT_KEY, []),
  );
  const [hover, setHover] = useState<Point | null>(null);
  const [libraryName, setLibraryName] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [seenChanges, setSeenChanges] = useState(selectedChanges);
  const cellSize = useCellSize(tileSize);

  // Another player changed this tile: undoing would wipe out their work.
  if (selectedChanges !== seenChanges) {
    setSeenChanges(selectedChanges);
    setHistory(NO_HISTORY);
  }

  useEffect(() => {
    localStorage.setItem(COLOR_KEY, JSON.stringify(color));
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
  }, [color, recent]);

  useEffect(() => {
    if (!confirmRemove) return;
    const timer = setTimeout(() => setConfirmRemove(false), 3000);
    return () => clearTimeout(timer);
  }, [confirmRemove]);

  // Tell the camera how much of the screen the panel covers.
  const panelRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const panel = panelRef.current!;
    const update = () => client.setRightInset(panel.offsetWidth + 16);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    return () => {
      observer.disconnect();
      client.setRightInset(0);
    };
  }, [client]);

  // Actions

  // Handlers read the cell from the client, because a fast stroke can fire
  // several events before React renders again.
  const currentContent = (): TileContent =>
    client.getTile(cell.x, cell.y) ?? null;
  const currentPixels = () => currentContent()?.pixels ?? blankPixels(tileSize);

  const edit = (content: TileContent, undoStep = true) => {
    const before = currentContent();
    client.editTile(cell, content);
    if (!undoStep) return;
    setHistory(({ past }) => ({
      past: [...past.slice(1 - UNDO_LIMIT), before],
      future: [],
    }));
  };

  const undo = () => {
    const { past, future } = history;
    if (!past.length) return;
    setHistory({
      past: past.slice(0, -1),
      future: [currentContent(), ...future],
    });
    client.editTile(cell, past[past.length - 1]);
  };

  const redo = () => {
    const { past, future } = history;
    if (!future.length) return;
    setHistory({ past: [...past, currentContent()], future: future.slice(1) });
    client.editTile(cell, future[0]);
  };

  const changeWalkable = (next: boolean) => {
    if (tile) edit({ pixels: tile.pixels, walkable: next, interaction });
    else setNewTileWalkable(next);
  };

  const changeInteraction = (next: Interaction | null, undoStep = true) => {
    if (tile) {
      edit({ pixels: tile.pixels, walkable, interaction: next }, undoStep);
    }
  };
  // Typing a text is one undo step, however many keys it takes.
  const typing = useRef(false);

  const remove = () => {
    if (!confirmRemove) {
      setConfirmRemove(true);
      return;
    }
    client.editTile(cell, null);
    client.closeEditor();
  };

  const loadLibraryTile = (item: LibraryItem) => {
    edit({
      pixels: decodePixels(item.pixels),
      walkable: origin || item.walkable,
      interaction, // belongs to the place, not to how it looks
    });
    client.useLibraryTile(item.id);
  };

  const saveToLibrary = (event: FormEvent) => {
    event.preventDefault();
    const name = libraryName.trim();
    if (!name) return;
    client.saveToLibrary(name, currentPixels(), walkable);
    setLibraryName("");
  };

  const chooseColor = (hex: string) => {
    setColor(hex);
    if (tool === "picker") setTool("pencil");
  };

  const rememberColor = (hex: string) =>
    setRecent((list) => [hex, ...list.filter((c) => c !== hex)].slice(0, 8));

  // Keyboard shortcuts. Capture phase, so Escape closes the editor before the
  // game sees it (the game would otherwise leave edit mode).
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopImmediatePropagation();
      if (isTyping(event.target)) (event.target as HTMLElement).blur();
      else client.closeEditor();
      return;
    }
    if (isTyping(event.target)) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.code === "KeyZ") {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (mod && event.code === "KeyY") {
      event.preventDefault();
      redo();
    } else if (!mod && !event.altKey) {
      const shortcut = TOOLS.find((t) => `Key${t.key}` === event.code);
      if (shortcut) setTool(shortcut.id);
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  // Painting on the grid

  const stroke = useRef<Point | null>(null);

  /** The pixel under the pointer. The border around the tile is at -1 and tileSize. */
  const pointAt = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const pixels = tileSize + 2;
    const point = {
      x: Math.floor(((event.clientX - rect.left) / rect.width) * pixels) - 1,
      y: Math.floor(((event.clientY - rect.top) / rect.height) * pixels) - 1,
    };
    return { point, onTile: isOnTile(point, tileSize) };
  };

  /** The color of a pixel of this tile or, outside of it, of a neighboring one. */
  const worldColorAt = ({ x, y }: Point) => {
    const dx = Math.floor(x / tileSize);
    const dy = Math.floor(y / tileSize);
    const source = client.getTile(cell.x + dx, cell.y + dy);
    if (!source) return "#000000";
    const inSource = { x: x - dx * tileSize, y: y - dy * tileSize };
    return rgbToHex(colorAt(source.pixels, inSource));
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    const { point, onTile } = pointAt(event);
    event.preventDefault();
    const pick =
      event.button === 2 ||
      event.altKey ||
      (event.button === 0 && tool === "picker");
    if (pick) {
      setColor(worldColorAt(point));
      if (tool === "picker" && event.button === 0) setTool("pencil");
      return;
    }
    if (event.button !== 0 || !onTile) return;
    rememberColor(color);
    const before = currentPixels();
    const rgb = hexToRgb(color);
    if (tool === "fill") {
      const pixels = floodFill(before, point, rgb);
      if (pixels !== before || !tile) edit({ pixels, walkable, interaction });
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    stroke.current = point;
    const pixels = drawLine(before, point, point, rgb);
    edit({ pixels, walkable, interaction });
  };

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const { point, onTile } = pointAt(event);
    const from = stroke.current;
    const next = onTile || !from ? point : null;
    setHover((prev) =>
      prev?.x === next?.x && prev?.y === next?.y ? prev : next,
    );
    if (!from || (from.x === point.x && from.y === point.y)) return;
    stroke.current = point;
    // The whole stroke is one undo step, made by its first pixel.
    const pixels = drawLine(currentPixels(), from, point, hexToRgb(color));
    edit({ pixels, walkable, interaction }, false);
  };

  const endStroke = () => {
    stroke.current = null;
  };

  // Drawing the grid and the in-context preview

  const hoveredSide = hover && borderSide(hover, tileSize);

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

    // The tile with a one pixel border of its neighbors.
    const buffer = document.createElement("canvas");
    buffer.width = pixels;
    buffer.height = pixels;
    const bufferCtx = buffer.getContext("2d")!;
    drawSurroundings(bufferCtx, client, cell, 1);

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
  }, [client, cell, tilesVersion, hover, tileSize, cellSize]);

  const previewRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = previewRef.current!;
    canvas.width = tileSize * 3;
    canvas.height = tileSize * 3;
    drawSurroundings(canvas.getContext("2d")!, client, cell, tileSize);
  }, [client, cell, tileSize, tilesVersion]);

  // Layout

  const coordinates = { x: String(cell.x), y: String(cell.y) };
  const gridPx = (tileSize + 2) * cellSize;

  return (
    <aside
      ref={panelRef}
      className={`${ui.panel} ${styles.panel}`}
      aria-label={t({ id: "editor.label" }, coordinates)}
    >
      <header className={styles.header}>
        <h2 className={styles.title}>
          <FormattedMessage id="editor.title" values={coordinates} />
        </h2>
        {origin && (
          <span className={styles.badge}>
            <FormattedMessage id="editor.origin" />
          </span>
        )}
        {!tile && (
          <span className={styles.badge}>
            <FormattedMessage id="editor.empty" />
          </span>
        )}
        <button
          className={`${ui.button} ${styles.close}`}
          onClick={() => client.closeEditor()}
          aria-label={t({ id: "editor.closeEditor" })}
          title={t({ id: "editor.closeHint" })}
        >
          ×
        </button>
      </header>

      <div className={styles.body}>
        <div className={styles.canvasColumn} style={{ width: gridPx }}>
          <div className={styles.toolbar}>
            {TOOLS.map(({ id, key }) => (
              <button
                key={id}
                className={`${ui.button} ${styles.tool}`}
                aria-pressed={tool === id}
                onClick={() => setTool(id)}
                title={`${t({ id: `editor.${id}` })} (${key})`}
              >
                <FormattedMessage id={`editor.${id}`} />
              </button>
            ))}
            <span className={styles.spacer} />
            <button
              className={`${ui.button} ${styles.tool}`}
              onClick={undo}
              disabled={!history.past.length}
              title={t({ id: "editor.undoHint" })}
            >
              <FormattedMessage id="editor.undo" />
            </button>
            <button
              className={`${ui.button} ${styles.tool}`}
              onClick={redo}
              disabled={!history.future.length}
              title={t({ id: "editor.redoHint" })}
            >
              <FormattedMessage id="editor.redo" />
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
          <p className={styles.hint}>
            <FormattedMessage id="editor.pickHint" />
          </p>
        </div>

        <div className={styles.side}>
          <section className={styles.section}>
            <h3 className={styles.heading}>
              <FormattedMessage id="editor.color" />
            </h3>
            <div className={styles.current}>
              <label
                className={styles.currentSwatch}
                style={{ background: color }}
                title={t({ id: "editor.anyColor" })}
              >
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
            <div className={styles.palette}>
              {PALETTE.map((c) => (
                <Swatch
                  key={c}
                  color={c}
                  active={c === color}
                  onPick={chooseColor}
                />
              ))}
            </div>
            {recent.length > 0 && (
              <>
                <h4 className={styles.subheading}>
                  <FormattedMessage id="editor.recent" />
                </h4>
                <div className={styles.palette}>
                  {recent.map((c) => (
                    <Swatch
                      key={c}
                      color={c}
                      active={c === color}
                      onPick={chooseColor}
                    />
                  ))}
                </div>
              </>
            )}
          </section>

          <section className={styles.section}>
            <label className={styles.toggle}>
              <input
                type="checkbox"
                checked={walkable}
                disabled={origin}
                onChange={(e) => changeWalkable(e.target.checked)}
              />
              <span>
                <strong>
                  <FormattedMessage id="editor.walkable" />
                </strong>
                <small>
                  <FormattedMessage
                    id={
                      origin
                        ? "editor.walkableOrigin"
                        : !tile
                          ? "editor.walkableEmpty"
                          : walkable
                            ? "editor.walkableOn"
                            : "editor.walkableOff"
                    }
                  />
                </small>
              </span>
            </label>
          </section>

          <section className={styles.section}>
            <label className={styles.toggle}>
              <input
                type="checkbox"
                checked={interaction !== null}
                disabled={!tile}
                onChange={(e) =>
                  changeInteraction(
                    e.target.checked ? { kind: "text", text: "" } : null,
                  )
                }
              />
              <span>
                <strong>
                  <FormattedMessage id="editor.interactable" />
                </strong>
                <small>
                  <FormattedMessage
                    id={
                      !tile
                        ? "editor.interactableEmpty"
                        : walkable
                          ? "editor.interactableStanding"
                          : "editor.interactableFacing"
                    }
                  />
                </small>
              </span>
            </label>
            {interaction && (
              <textarea
                className={`${ui.input} ${styles.interactionText}`}
                rows={3}
                maxLength={MAX_INTERACTION_TEXT}
                placeholder={t({ id: "editor.textPlaceholder" })}
                aria-label={t({ id: "editor.textLabel" })}
                value={interaction.text}
                onFocus={() => (typing.current = false)}
                onChange={(e) => {
                  const next: Interaction = {
                    kind: "text",
                    text: e.target.value,
                  };
                  changeInteraction(next, !typing.current);
                  typing.current = true;
                }}
              />
            )}
          </section>

          <section className={styles.section}>
            <h3 className={styles.heading}>
              <FormattedMessage id="editor.preview" />
            </h3>
            <canvas
              ref={previewRef}
              className={styles.preview}
              style={{ width: tileSize * 6, height: tileSize * 6 }}
              aria-label={t({ id: "editor.previewLabel" })}
            />
          </section>
        </div>
      </div>

      <section className={styles.library}>
        <h3 className={styles.heading}>
          <FormattedMessage id="editor.library" />{" "}
          <span className={styles.count}>{library.length}</span>
        </h3>
        {library.length === 0 ? (
          <p className={styles.empty}>
            <FormattedMessage id="editor.libraryEmpty" />
          </p>
        ) : (
          <ul className={styles.libraryGrid}>
            {library.map((item) => (
              <LibraryEntry
                key={item.id}
                item={item}
                tileSize={tileSize}
                onUse={() => loadLibraryTile(item)}
                onDelete={() => client.deleteFromLibrary(item.id)}
              />
            ))}
          </ul>
        )}
        <form className={styles.saveRow} onSubmit={saveToLibrary}>
          <input
            className={`${ui.input} ${styles.saveInput}`}
            placeholder={t({ id: "editor.libraryNamePlaceholder" })}
            maxLength={MAX_LIBRARY_NAME}
            value={libraryName}
            onChange={(e) => setLibraryName(e.target.value)}
            aria-label={t({ id: "editor.libraryNameLabel" })}
          />
          <button className={ui.button} disabled={!libraryName.trim()}>
            <FormattedMessage id="editor.librarySave" />
          </button>
        </form>
      </section>

      <footer className={styles.footer}>
        <button
          className={`${ui.button} ${ui.danger}`}
          onClick={remove}
          disabled={origin || !tile}
          title={t({
            id: origin ? "editor.removeOrigin" : "editor.removeHint",
          })}
        >
          <FormattedMessage
            id={confirmRemove ? "editor.removeConfirm" : "editor.remove"}
          />
        </button>
        <span className={styles.spacer} />
        <button className={ui.button} onClick={() => client.closeEditor()}>
          <FormattedMessage id="editor.close" />
        </button>
      </footer>
    </aside>
  );
}

function Swatch({
  color,
  active,
  onPick,
}: {
  color: string;
  active: boolean;
  onPick: (color: string) => void;
}) {
  return (
    <button
      className={styles.swatch}
      style={{ background: color }}
      aria-label={color}
      aria-pressed={active}
      title={color}
      onClick={() => onPick(color)}
    />
  );
}

function LibraryEntry({
  item,
  tileSize,
  onUse,
  onDelete,
}: {
  item: LibraryItem;
  tileSize: number;
  onUse: () => void;
  onDelete: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { formatMessage: t } = useIntl();
  const { name } = item;
  const hint = [
    t({ id: "library.use" }, { name }),
    item.createdBy && t({ id: "library.by" }, { name: item.createdBy }),
    !item.walkable && t({ id: "library.notWalkable" }),
  ];
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    pixelsToCanvas(decodePixels(item.pixels), tileSize, ref.current!);
  }, [item.pixels, tileSize]);

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(timer);
  }, [armed]);

  return (
    <li className={styles.entry}>
      <button
        className={styles.entryUse}
        onClick={onUse}
        title={hint.filter(Boolean).join(" · ")}
      >
        <canvas ref={ref} className={styles.thumb} />
        <span className={styles.entryName}>{name}</span>
      </button>
      <button
        className={`${styles.entryDelete} ${armed ? styles.armed : ""}`}
        onClick={() => (armed ? onDelete() : setArmed(true))}
        aria-label={t(
          { id: armed ? "library.deleteConfirm" : "library.delete" },
          { name },
        )}
        title={t({
          id: armed ? "library.deleteConfirmHint" : "library.deleteHint",
        })}
      >
        {armed ? <FormattedMessage id="library.deleteArmed" /> : "×"}
      </button>
    </li>
  );
}
