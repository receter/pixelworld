import {
  type FormEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FormattedMessage, useIntl } from "react-intl";

import { HITBOX } from "../../shared/movement.ts";
import {
  type Interaction,
  isOrigin,
  type Layer,
  type LibraryItem,
  MAX_INTERACTION_TEXT,
  MAX_LIBRARY_NAME,
} from "../../shared/protocol.ts";
import { isTyping } from "../game/dom.ts";
import {
  type Cell,
  decodeTop,
  type GameClient,
  type TileContent,
} from "../game/GameClient.ts";
import {
  BLOCKED_COLOR,
  hitboxToPixels,
  pixelsToHitbox,
} from "../game/hitbox.ts";
import { colorAt, type Pixels, type Point } from "../game/paint.ts";
import {
  blankPixels,
  decodePixels,
  pixelsToCanvas,
  type Rgba,
  TRANSPARENT,
} from "../game/pixels.ts";
import { PaintCanvas } from "./PaintCanvas.tsx";
import styles from "./TileEditor.module.css";
import { ToolOptions } from "./ToolOptions.tsx";
import ui from "./ui.module.css";
import { useArmed } from "./useArmed.ts";
import { type PaintTools, TOOLS, usePaintTools } from "./usePaintTools.ts";

const UNDO_LIMIT = 100;
const LAYERS: Layer[] = ["bottom", "top"];
/** How strong a layer is drawn while painting something else above it. */
const DIMMED = 0.4;

// Every edit goes straight into the world, so undo steps are whole cells.
interface History {
  past: TileContent[];
  future: TileContent[];
}

const NO_HISTORY: History = { past: [], future: [] };

// Helpers

/**
 * Fills the canvas with the cell and its neighbors, the cell starting at
 * `offset`, as needed to paint a part of them.
 */
function drawSurroundings(
  ctx: CanvasRenderingContext2D,
  client: GameClient,
  cell: Cell,
  offset: number,
  view: Layer | "hitbox",
) {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  const size = client.tileSize;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const tile = client.getTile(cell.x + dx, cell.y + dy);
      if (!tile) continue;
      const x = offset + dx * size;
      const y = offset + dy * size;
      ctx.globalAlpha = view === "top" ? DIMMED : 1;
      ctx.drawImage(tile.canvas, x, y);
      ctx.globalAlpha = 1;
      if (view === "hitbox") {
        const pixels = hitboxToPixels(tile, size);
        ctx.drawImage(pixelsToCanvas(pixels, size), x, y);
      } else if (tile.top && view === "top") {
        ctx.drawImage(tile.top.canvas, x, y);
      }
    }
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
  const room = Math.min(window.innerHeight - 416, window.innerWidth - 480, 448);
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
  layer: Layer;
  newTopHides: boolean;
}

export function TileEditor({
  client,
  cell,
  tileSize,
  tilesVersion,
  selectedChanges,
  library,
  layer,
  newTopHides,
}: Props) {
  const origin = isOrigin(cell.x, cell.y);
  // The world is the only copy of the tile; there is no separate draft.
  const tile = client.getTile(cell.x, cell.y);
  // An empty cell isn't walkable, but usually should be once it is painted.
  const [newTileWalkable, setNewTileWalkable] = useState(true);
  const walkable = origin || (tile?.walkable ?? newTileWalkable);
  const blocksPartly = !walkable && !!tile?.hitbox;
  const interaction = tile?.interaction ?? null;
  const hideWhenUnder = tile?.top?.hideWhenUnder ?? newTopHides;
  const { formatMessage: t } = useIntl();
  const [history, setHistory] = useState(NO_HISTORY);
  /** The hitbox belongs to the bottom layer and is painted in its place. */
  const [paintingHitbox, setPaintingHitbox] = useState(false);
  const tools = usePaintTools(
    paintingHitbox ? "mask" : layer === "top" ? "transparent" : "opaque",
    BLOCKED_COLOR,
  );
  const [libraryName, setLibraryName] = useState("");
  /** The library tile clicked last. Of several with one name, saving takes it. */
  const [loadedId, setLoadedId] = useState<number | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useArmed(6000);
  const [confirmRemove, setConfirmRemove] = useArmed();
  const [seenChanges, setSeenChanges] = useState(selectedChanges);
  const cellSize = useCellSize(tileSize);

  // Another player changed this tile: undoing would wipe out their work.
  if (selectedChanges !== seenChanges) {
    setSeenChanges(selectedChanges);
    setHistory(NO_HISTORY);
  }

  // The tile can disappear, by undoing or because of someone else.
  if (paintingHitbox && !tile) setPaintingHitbox(false);

  const libraryItems = library.filter((item) => item.layer === layer);
  const sameName = libraryItems.filter(
    ({ name }) => name === libraryName.trim(),
  );
  const overwritten =
    sameName.find(({ id }) => id === loadedId) ?? sameName.at(0);
  const canSave = layer === "top" ? !!tile?.top : !!tile;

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
  const contentOrNew = (): NonNullable<TileContent> =>
    currentContent() ?? {
      pixels: blankPixels(tileSize),
      walkable,
      hitbox: null,
      interaction: null,
      top: null,
    };
  const currentPixels = () => {
    const content = contentOrNew();
    if (paintingHitbox) return hitboxToPixels(content, tileSize);
    if (layer === "bottom") return content.pixels;
    return content.top?.pixels ?? blankPixels(tileSize, TRANSPARENT);
  };

  const edit = (content: TileContent, undoStep = true) => {
    const before = currentContent();
    client.editTile(cell, content);
    if (!undoStep) return;
    setHistory(({ past }) => ({
      past: [...past.slice(1 - UNDO_LIMIT), before],
      future: [],
    }));
  };

  const change = (
    changes: Partial<NonNullable<TileContent>>,
    undoStep = true,
  ) => edit({ ...contentOrNew(), ...changes }, undoStep);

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
    if (tile) change({ walkable: next, hitbox: null });
    else setNewTileWalkable(next);
  };

  const changeInteraction = (next: Interaction | null, undoStep = true) => {
    if (tile) change({ interaction: next }, undoStep);
  };
  // Typing a text is one undo step, however many keys it takes.
  const typing = useRef(false);

  const changeHideWhenUnder = (next: boolean) => {
    client.setNewTopHides(next);
    if (tile?.top) {
      change({ top: { pixels: tile.top.pixels, hideWhenUnder: next } });
    }
  };

  const remove = () => {
    if (!confirmRemove) {
      setConfirmRemove(true);
      return;
    }
    client.editTile(cell, null);
    client.closeEditor();
  };

  // Changes only the layer the library tile holds. The interaction stays: it
  // belongs to the place, not to how it looks.
  const loadLibraryTile = (item: LibraryItem) => {
    if (item.layer === "top") {
      change({ top: decodeTop(item) });
    } else {
      const walkable = origin || item.walkable;
      change({
        pixels: decodePixels(item.pixels),
        walkable,
        hitbox: walkable || !item.hitbox ? null : decodePixels(item.hitbox),
      });
    }
    client.useLibraryTile(item.id);
    setLoadedId(item.id);
    changeLibraryName(item.name);
  };

  const changeLibraryName = (name: string) => {
    setLibraryName(name);
    setConfirmOverwrite(false);
  };

  const saveToLibrary = (event: FormEvent) => {
    event.preventDefault();
    const name = libraryName.trim();
    if (!name || !canSave) return;
    if (overwritten && !confirmOverwrite) {
      setConfirmOverwrite(true);
      return;
    }
    client.saveToLibrary(name, layer, contentOrNew(), overwritten?.id ?? null);
    changeLibraryName("");
  };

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
      const shortcut = TOOLS.find(({ key }) => `Key${key}` === event.code);
      if (shortcut) tools.setTool(shortcut.id);
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  // Painting

  const paint = (pixels: Pixels, undoStep: boolean) => {
    if (paintingHitbox) return change(pixelsToHitbox(pixels), undoStep);
    if (layer === "bottom") return change({ pixels }, undoStep);
    const hideWhenUnder = currentContent()?.top?.hideWhenUnder ?? newTopHides;
    change({ top: { pixels, hideWhenUnder } }, undoStep);
  };

  /** The color of a pixel of this tile or, outside of it, of a neighboring one. */
  const worldColorAt = ({ x, y }: Point): Rgba => {
    const dx = Math.floor(x / tileSize);
    const dy = Math.floor(y / tileSize);
    const source = client.getTile(cell.x + dx, cell.y + dy);
    if (!source) return [0, 0, 0, 255];
    const inSource = { x: x - dx * tileSize, y: y - dy * tileSize };
    if (layer === "top" && source.top) {
      const color = colorAt(source.top.pixels, inSource);
      if (color[3] > 0) return color;
    }
    return colorAt(source.pixels, inSource);
  };

  // Layout

  const coordinates = { x: String(cell.x), y: String(cell.y) };
  const gridPx = (tileSize + 2) * cellSize;
  const view = paintingHitbox ? "hitbox" : layer;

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
          <div className={ui.toolbar} role="group">
            {LAYERS.map((id) => (
              <button
                key={id}
                className={`${ui.button} ${ui.tool} ${styles.layer}`}
                aria-pressed={layer === id}
                onClick={() => {
                  if (id !== layer) changeLibraryName("");
                  client.setLayer(id);
                  setPaintingHitbox(false);
                }}
                title={t({ id: `editor.${id}LayerHint` })}
              >
                <FormattedMessage id={`editor.${id}Layer`} />
              </button>
            ))}
          </div>
          <PaintCanvas
            tools={tools}
            tileSize={tileSize}
            cellSize={cellSize}
            blank={layer === "top" ? !tile?.top : !tile}
            getPixels={currentPixels}
            onPaint={paint}
            colorAt={worldColorAt}
            draw={(ctx) => drawSurroundings(ctx, client, cell, 1, view)}
            version={`${tilesVersion} ${view}`}
            history={{
              undo,
              redo,
              canUndo: history.past.length > 0,
              canRedo: history.future.length > 0,
            }}
          />
          <p className={styles.hint}>
            {paintingHitbox ? (
              <FormattedMessage id="editor.hitboxHint" values={HITBOX} />
            ) : (
              <FormattedMessage id="editor.pickHint" />
            )}
          </p>
        </div>

        <div className={styles.side}>
          {paintingHitbox ? (
            <HitboxOptions tools={tools} />
          ) : (
            <ToolOptions tools={tools} />
          )}

          {layer === "top" ? (
            <section className={styles.section}>
              <label
                className={styles.toggle}
                title={t({ id: "editor.hideWhenUnderHint" })}
              >
                <input
                  type="checkbox"
                  checked={hideWhenUnder}
                  onChange={(e) => changeHideWhenUnder(e.target.checked)}
                />
                <span>
                  <strong>
                    <FormattedMessage id="editor.hideWhenUnder" />
                  </strong>
                  {!tile?.top && (
                    <small>
                      <FormattedMessage id="editor.hideWhenUnderEmpty" />
                    </small>
                  )}
                </span>
              </label>
              <button
                className={`${ui.button} ${ui.danger}`}
                disabled={!tile?.top}
                onClick={() => change({ top: null })}
              >
                <FormattedMessage id="editor.removeTop" />
              </button>
            </section>
          ) : (
            <>
              <section className={styles.section}>
                <label className={styles.toggle}>
                  <input
                    ref={(input) => {
                      if (input) input.indeterminate = blocksPartly;
                    }}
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
                                : blocksPartly
                                  ? "editor.walkablePartly"
                                  : "editor.walkableOff"
                        }
                      />
                    </small>
                  </span>
                </label>
                <button
                  className={`${ui.button} ${ui.tool}`}
                  aria-pressed={paintingHitbox}
                  disabled={origin || !tile}
                  onClick={() => setPaintingHitbox(!paintingHitbox)}
                  title={t({ id: "editor.editHitboxHint" })}
                >
                  <FormattedMessage
                    id={
                      paintingHitbox ? "editor.hitboxDone" : "editor.editHitbox"
                    }
                  />
                </button>
              </section>

              {!paintingHitbox && (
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
                        <FormattedMessage id="editor.showsText" />
                      </strong>
                      <small>
                        <FormattedMessage
                          id={
                            !tile
                              ? "editor.paintFirst"
                              : walkable
                                ? "editor.showsTextStanding"
                                : "editor.showsTextFacing"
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
              )}
            </>
          )}
        </div>
      </div>

      <section className={styles.library}>
        <h3 className={styles.heading}>
          <FormattedMessage id={`editor.${layer}Library`} />{" "}
          <span className={styles.count}>{libraryItems.length}</span>
        </h3>
        {libraryItems.length === 0 ? (
          <p className={styles.empty}>
            <FormattedMessage id="editor.libraryEmpty" />
          </p>
        ) : (
          <ul className={styles.libraryGrid}>
            {libraryItems.map((item) => (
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
            onChange={(e) => changeLibraryName(e.target.value)}
            aria-label={t({ id: "editor.libraryNameLabel" })}
          />
          <button
            className={`${ui.button} ${confirmOverwrite ? ui.danger : ""}`}
            disabled={!libraryName.trim() || !canSave}
          >
            <FormattedMessage
              id={
                confirmOverwrite
                  ? "editor.libraryOverwrite"
                  : "editor.librarySave"
              }
            />
          </button>
          {confirmOverwrite && (
            <p className={styles.warning} role="alert">
              <FormattedMessage
                id="editor.libraryOverwriteHint"
                values={{ name: libraryName.trim() }}
              />
            </p>
          )}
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
        <span className={ui.spacer} />
        <button className={ui.button} onClick={() => client.closeEditor()}>
          <FormattedMessage id="editor.close" />
        </button>
      </footer>
    </aside>
  );
}

/** A hitbox has no colors: pixels block players or they don't. */
function HitboxOptions({ tools }: { tools: PaintTools }) {
  return (
    <section className={styles.section}>
      <h3 className={styles.heading}>
        <FormattedMessage id="editor.hitbox" />
      </h3>
      <div className={styles.maskOptions} role="group">
        {[true, false].map((on) => (
          <button
            key={String(on)}
            className={`${ui.button} ${styles.maskOption}`}
            aria-pressed={tools.maskOn === on}
            onClick={() => tools.setMaskOn(on)}
          >
            <span className={on ? styles.blocked : styles.free} />
            <FormattedMessage
              id={on ? "editor.hitboxBlocked" : "editor.hitboxFree"}
            />
          </button>
        ))}
      </div>
    </section>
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
  const title = [
    t({ id: "library.use" }, { name }),
    item.createdBy && t({ id: "library.by" }, { name: item.createdBy }),
    item.layer === "bottom" &&
      !item.walkable &&
      t({ id: "library.notWalkable" }),
  ];
  const [armed, setArmed] = useArmed();

  useEffect(() => {
    pixelsToCanvas(decodePixels(item.pixels), tileSize, ref.current!);
  }, [item, tileSize]);

  return (
    <li className={styles.entry}>
      <button
        className={styles.entryUse}
        onClick={onUse}
        title={title.filter(Boolean).join(" · ")}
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
