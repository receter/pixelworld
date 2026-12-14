import {
  type FormEvent,
  type PointerEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";

import {
  isOrigin,
  type LibraryItem,
  MAX_LIBRARY_NAME,
} from "../../shared/protocol.ts";
import { isTyping } from "../game/dom.ts";
import type { Cell, GameClient, PendingAction } from "../game/GameClient.ts";
import {
  colorAt,
  drawLine,
  floodFill,
  type Pixels,
  type Point,
} from "../game/paint.ts";
import {
  blankPixels,
  decodePixels,
  hexToRgb,
  pixelsToCanvas,
  type Rgb,
  rgbToHex,
  samePixels,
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

const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: "pencil", label: "Pencil", key: "B" },
  { id: "fill", label: "Fill", key: "G" },
  { id: "picker", label: "Picker", key: "I" },
];

// Pixels with undo/redo

interface History {
  pixels: Pixels;
  past: Pixels[];
  future: Pixels[];
}

type HistoryAction =
  | { type: "stroke"; from: Point; to: Point; rgb: Rgb; begin: boolean }
  | { type: "fill"; at: Point; rgb: Rgb }
  | { type: "load"; pixels: Pixels }
  | { type: "reset"; pixels: Pixels }
  | { type: "undo" }
  | { type: "redo" };

function historyReducer(state: History, action: HistoryAction): History {
  const remember = (pixels: Pixels): History =>
    pixels === state.pixels
      ? state
      : {
          pixels,
          past: [...state.past.slice(1 - UNDO_LIMIT), state.pixels],
          future: [],
        };

  switch (action.type) {
    case "stroke": {
      const pixels = drawLine(state.pixels, action.from, action.to, action.rgb);
      // A stroke's first segment makes the undo entry; later segments extend it.
      return action.begin ? remember(pixels) : { ...state, pixels };
    }
    case "fill":
      return remember(floodFill(state.pixels, action.at, action.rgb));
    case "load":
      return remember(action.pixels);
    case "reset":
      return { pixels: action.pixels, past: [], future: [] };
    case "undo":
      if (!state.past.length) return state;
      return {
        pixels: state.past[state.past.length - 1],
        past: state.past.slice(0, -1),
        future: [state.pixels, ...state.future],
      };
    case "redo":
      if (!state.future.length) return state;
      return {
        pixels: state.future[0],
        past: [...state.past, state.pixels],
        future: state.future.slice(1),
      };
  }
}

// Helpers

interface Snapshot {
  pixels: Pixels;
  walkable: boolean;
  exists: boolean;
}

function snapshotOf(
  client: GameClient,
  cell: Cell,
  tileSize: number,
): Snapshot {
  const tile = client.getTile(cell.x, cell.y);
  return {
    pixels: tile ? tile.pixels.slice() : blankPixels(tileSize),
    // New tiles are usually meant to be walked on.
    walkable: tile?.walkable ?? true,
    exists: tile !== undefined,
  };
}

function readJson<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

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
  return Math.max(4, Math.min(14, Math.floor(room / tileSize)));
}

// The editor

interface Props {
  client: GameClient;
  cell: Cell;
  tileSize: number;
  tilesVersion: number;
  library: LibraryItem[];
  pending: PendingAction | null;
}

export function TileEditor({
  client,
  cell,
  tileSize,
  tilesVersion,
  library,
  pending,
}: Props) {
  const origin = isOrigin(cell.x, cell.y);
  const [initial] = useState(() => snapshotOf(client, cell, tileSize));
  const [baseline, setBaseline] = useState(initial);
  const [history, dispatch] = useReducer(historyReducer, {
    pixels: initial.pixels,
    past: [],
    future: [],
  });
  const [walkable, setWalkable] = useState(initial.walkable);
  const [tool, setTool] = useState<Tool>("pencil");
  const [color, setColor] = useState(() => readJson(COLOR_KEY, "#6abe30"));
  const [recent, setRecent] = useState<string[]>(() =>
    readJson(RECENT_KEY, []),
  );
  const [hover, setHover] = useState<Point | null>(null);
  const [libraryName, setLibraryName] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [seenVersion, setSeenVersion] = useState(tilesVersion);
  const cellSize = useCellSize(tileSize);

  const pixels = history.pixels;
  const dirty =
    !samePixels(pixels, baseline.pixels) || walkable !== baseline.walkable;

  // The tile changed on the server (our own placement echoing back, or another
  // player). Adopt it, unless we have unsaved work that would be lost.
  if (tilesVersion !== seenVersion) {
    setSeenVersion(tilesVersion);
    const server = snapshotOf(client, cell, tileSize);
    const changed =
      server.exists !== baseline.exists ||
      server.walkable !== baseline.walkable ||
      !samePixels(server.pixels, baseline.pixels);
    if (changed) {
      setBaseline(server);
      if (!dirty) {
        dispatch({ type: "reset", pixels: server.pixels });
        setWalkable(server.walkable);
      }
    }
  }

  useEffect(() => {
    client.setEditorDirty(dirty);
  }, [client, dirty]);
  useEffect(() => () => client.setEditorDirty(false), [client]);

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

  const place = () => {
    const finalWalkable = origin || walkable;
    client.placeTile(cell.x, cell.y, pixels, finalWalkable);
    setBaseline({ pixels, walkable: finalWalkable, exists: true });
  };

  const remove = () => {
    if (!confirmRemove) {
      setConfirmRemove(true);
      return;
    }
    client.removeTile(cell.x, cell.y);
    client.setEditorDirty(false);
    client.closeEditor();
  };

  const loadLibraryTile = (item: LibraryItem) => {
    dispatch({ type: "load", pixels: decodePixels(item.pixels) });
    if (!origin) setWalkable(item.walkable);
  };

  const saveToLibrary = (event: FormEvent) => {
    event.preventDefault();
    const name = libraryName.trim();
    if (!name) return;
    client.saveToLibrary(name, pixels, origin || walkable);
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
      else if (pending) client.resolvePending(false);
      else client.closeEditor();
      return;
    }
    if (isTyping(event.target)) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.code === "KeyZ") {
      event.preventDefault();
      dispatch({ type: event.shiftKey ? "redo" : "undo" });
    } else if (mod && event.code === "KeyY") {
      event.preventDefault();
      dispatch({ type: "redo" });
    } else if (mod && event.code === "KeyS") {
      event.preventDefault();
      place();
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

  const pointAt = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const point = {
      x: Math.floor(((event.clientX - rect.left) / rect.width) * tileSize),
      y: Math.floor(((event.clientY - rect.top) / rect.height) * tileSize),
    };
    const inside =
      point.x >= 0 && point.y >= 0 && point.x < tileSize && point.y < tileSize;
    return { point, inside };
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    const { point, inside } = pointAt(event);
    if (!inside) return;
    event.preventDefault();
    const pick =
      event.button === 2 ||
      event.altKey ||
      (event.button === 0 && tool === "picker");
    if (pick) {
      setColor(rgbToHex(colorAt(pixels, point)));
      if (tool === "picker" && event.button === 0) setTool("pencil");
      return;
    }
    if (event.button !== 0) return;
    rememberColor(color);
    if (tool === "fill") {
      dispatch({ type: "fill", at: point, rgb: hexToRgb(color) });
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    stroke.current = point;
    dispatch({
      type: "stroke",
      from: point,
      to: point,
      rgb: hexToRgb(color),
      begin: true,
    });
  };

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const { point, inside } = pointAt(event);
    const next = inside ? point : null;
    setHover((prev) =>
      prev?.x === next?.x && prev?.y === next?.y ? prev : next,
    );
    const from = stroke.current;
    if (!from || (from.x === point.x && from.y === point.y)) return;
    stroke.current = point;
    dispatch({
      type: "stroke",
      from,
      to: point,
      rgb: hexToRgb(color),
      begin: false,
    });
  };

  const endStroke = () => {
    stroke.current = null;
  };

  // Drawing the grid and the in-context preview

  const gridRef = useRef<HTMLCanvasElement>(null);
  const bufferRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = gridRef.current!;
    const dpr = window.devicePixelRatio || 1;
    const size = Math.round(tileSize * cellSize * dpr);
    if (canvas.width !== size) {
      canvas.width = size;
      canvas.height = size;
    }
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    bufferRef.current = pixelsToCanvas(
      pixels,
      tileSize,
      bufferRef.current ?? undefined,
    );
    ctx.drawImage(bufferRef.current, 0, 0, size, size);

    const step = size / tileSize;
    const lines = (every: number, color: string) => {
      ctx.beginPath();
      for (let i = every; i < tileSize; i += every) {
        const v = Math.round(i * step) + 0.5;
        ctx.moveTo(v, 0);
        ctx.lineTo(v, size);
        ctx.moveTo(0, v);
        ctx.lineTo(size, v);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.stroke();
    };
    if (cellSize >= 6) lines(1, "rgba(255,255,255,0.07)");
    lines(8, "rgba(255,255,255,0.2)");

    if (hover) {
      const x = Math.round(hover.x * step);
      const y = Math.round(hover.y * step);
      const s = Math.round(step);
      ctx.lineWidth = Math.max(1, Math.round(dpr));
      ctx.strokeStyle = "#000";
      ctx.strokeRect(x + 0.5, y + 0.5, s - 1, s - 1);
      ctx.strokeStyle = "#fff";
      ctx.strokeRect(x + 1.5, y + 1.5, s - 3, s - 3);
    }
  }, [pixels, hover, tileSize, cellSize]);

  const previewRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = previewRef.current!;
    canvas.width = tileSize * 3;
    canvas.height = tileSize * 3;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const neighbor = client.getTile(cell.x + dx, cell.y + dy);
        if (neighbor && (dx || dy)) {
          ctx.drawImage(
            neighbor.canvas,
            (dx + 1) * tileSize,
            (dy + 1) * tileSize,
          );
        }
      }
    }
    ctx.putImageData(new ImageData(pixels, tileSize), tileSize, tileSize);
  }, [client, cell.x, cell.y, pixels, tileSize, tilesVersion]);

  // Layout

  const gridPx = tileSize * cellSize;

  return (
    <aside
      ref={panelRef}
      className={`${ui.panel} ${styles.panel}`}
      aria-label={`Tile editor for cell ${cell.x}, ${cell.y}`}
    >
      <header className={styles.header}>
        <h2 className={styles.title}>
          Tile ({cell.x}, {cell.y})
        </h2>
        {origin && <span className={styles.badge}>origin</span>}
        {!baseline.exists && <span className={styles.badge}>new</span>}
        {dirty && (
          <span className={`${styles.badge} ${styles.unsaved}`}>unsaved</span>
        )}
        <button
          className={`${ui.button} ${styles.close}`}
          onClick={() => client.closeEditor()}
          aria-label="Close editor"
          title="Close (Esc)"
        >
          ×
        </button>
      </header>

      <div className={styles.body}>
        <div className={styles.canvasColumn} style={{ width: gridPx }}>
          <div className={styles.toolbar}>
            {TOOLS.map((t) => (
              <button
                key={t.id}
                className={`${ui.button} ${styles.tool}`}
                aria-pressed={tool === t.id}
                onClick={() => setTool(t.id)}
                title={`${t.label} (${t.key})`}
              >
                {t.label}
              </button>
            ))}
            <span className={styles.spacer} />
            <button
              className={`${ui.button} ${styles.tool}`}
              onClick={() => dispatch({ type: "undo" })}
              disabled={!history.past.length}
              title="Undo (Ctrl+Z)"
            >
              Undo
            </button>
            <button
              className={`${ui.button} ${styles.tool}`}
              onClick={() => dispatch({ type: "redo" })}
              disabled={!history.future.length}
              title="Redo (Ctrl+Shift+Z)"
            >
              Redo
            </button>
          </div>
          <canvas
            ref={gridRef}
            className={styles.grid}
            style={{ width: gridPx, height: gridPx }}
            data-tool={tool}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endStroke}
            onPointerCancel={endStroke}
            onPointerLeave={() => setHover(null)}
            onContextMenu={(e) => e.preventDefault()}
          />
          <p className={styles.hint}>
            Right-click or Alt+click picks a color from the tile
          </p>
        </div>

        <div className={styles.side}>
          <section className={styles.section}>
            <h3 className={styles.heading}>Color</h3>
            <div className={styles.current}>
              <label
                className={styles.currentSwatch}
                style={{ background: color }}
                title="Pick any color"
              >
                <input
                  type="color"
                  value={color}
                  onChange={(e) => chooseColor(e.target.value)}
                  className={styles.colorInput}
                  aria-label="Custom color"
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
                <h4 className={styles.subheading}>Recent</h4>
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
                checked={origin || walkable}
                disabled={origin}
                onChange={(e) => setWalkable(e.target.checked)}
              />
              <span>
                <strong>Walkable</strong>
                <small>
                  {origin
                    ? "The origin is the spawn point, so it stays walkable."
                    : walkable
                      ? "Players can walk onto this tile."
                      : "Players can't enter this tile."}
                </small>
              </span>
            </label>
          </section>

          <section className={styles.section}>
            <h3 className={styles.heading}>In the world</h3>
            <canvas
              ref={previewRef}
              className={styles.preview}
              style={{ width: tileSize * 6, height: tileSize * 6 }}
              aria-label="Preview of this tile next to its neighbors"
            />
          </section>
        </div>
      </div>

      <section className={styles.library}>
        <h3 className={styles.heading}>
          Tile library <span className={styles.count}>{library.length}</span>
        </h3>
        {library.length === 0 ? (
          <p className={styles.empty}>
            No saved tiles yet. Save this one to reuse it on other cells.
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
            placeholder="Name, e.g. grass"
            maxLength={MAX_LIBRARY_NAME}
            value={libraryName}
            onChange={(e) => setLibraryName(e.target.value)}
            aria-label="Library tile name"
          />
          <button className={ui.button} disabled={!libraryName.trim()}>
            Save to library
          </button>
        </form>
      </section>

      <footer className={styles.footer}>
        <button
          className={`${ui.button} ${ui.danger}`}
          onClick={remove}
          disabled={origin || !baseline.exists}
          title={
            origin
              ? "The origin can't be removed"
              : "Make this cell empty again"
          }
        >
          {confirmRemove ? "Really remove?" : "Remove tile"}
        </button>
        <span className={styles.spacer} />
        <button className={ui.button} onClick={() => client.closeEditor()}>
          Close
        </button>
        <button
          className={`${ui.button} ${ui.primary}`}
          onClick={place}
          disabled={baseline.exists && !dirty}
          title="Place tile (Ctrl+S)"
        >
          Place tile
        </button>
      </footer>

      {pending && (
        <div
          className={styles.confirm}
          role="alertdialog"
          aria-labelledby="unsaved-title"
        >
          <div className={`${ui.panel} ${styles.confirmBox}`}>
            <p id="unsaved-title" className={styles.confirmTitle}>
              Unsaved changes
            </p>
            <p className={styles.confirmText}>
              Place this tile before you go, or discard your changes?
            </p>
            <div className={styles.confirmActions}>
              <button
                className={ui.button}
                onClick={() => client.resolvePending(false)}
              >
                Keep editing
              </button>
              <button
                className={`${ui.button} ${ui.danger}`}
                onClick={() => client.resolvePending(true)}
              >
                Discard
              </button>
              <button
                className={`${ui.button} ${ui.primary}`}
                autoFocus
                onClick={() => {
                  place();
                  client.resolvePending(true);
                }}
              >
                Place tile
              </button>
            </div>
          </div>
        </div>
      )}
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
        title={`Paint “${item.name}” into this tile${item.createdBy ? ` · by ${item.createdBy}` : ""}${item.walkable ? "" : " · not walkable"}`}
      >
        <canvas ref={ref} className={styles.thumb} />
        <span className={styles.entryName}>{item.name}</span>
      </button>
      <button
        className={`${styles.entryDelete} ${armed ? styles.armed : ""}`}
        onClick={() => (armed ? onDelete() : setArmed(true))}
        aria-label={
          armed ? `Confirm deleting ${item.name}` : `Delete ${item.name}`
        }
        title={armed ? "Click again to delete" : "Delete from library"}
      >
        {armed ? "Delete?" : "×"}
      </button>
    </li>
  );
}
