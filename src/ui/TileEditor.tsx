import { type FormEvent, useRef, useState } from "react";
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
import panel from "./SidePanel.module.css";
import { SidePanel } from "./SidePanel.tsx";
import { Thumbnail } from "./Thumbnail.tsx";
import styles from "./TileEditor.module.css";
import { ToolOptions } from "./ToolOptions.tsx";
import ui from "./ui.module.css";
import { useArmed } from "./useArmed.ts";
import { useCellSize } from "./useCellSize.ts";
import { useHistory } from "./useHistory.ts";
import { type PaintTools, usePaintTools } from "./usePaintTools.ts";

const LAYERS: Layer[] = ["bottom", "top"];
/** How strong a layer is drawn while painting something else above it. */
const DIMMED = 0.4;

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
  const item = client.getItemAt(cell.x, cell.y);
  const hideWhenUnder = tile?.top?.hideWhenUnder ?? newTopHides;
  const { formatMessage: t } = useIntl();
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

  // The tile can disappear, by undoing or because of someone else.
  if (paintingHitbox && !tile) setPaintingHitbox(false);

  const libraryItems = library.filter((item) => item.layer === layer);
  const sameName = libraryItems.filter(
    ({ name }) => name === libraryName.trim(),
  );
  const overwritten =
    sameName.find(({ id }) => id === loadedId) ?? sameName.at(0);
  const canSave = layer === "top" ? !!tile?.top : !!tile;

  // Actions

  // Handlers read the cell from the client, because a fast stroke can fire
  // several events before React renders again.
  const currentContent = (): TileContent =>
    client.getTile(cell.x, cell.y) ?? null;
  // Every edit goes straight into the world, so undo steps are whole cells.
  const history = useHistory(currentContent, (content) =>
    client.editTile(cell, content),
  );
  // Another player changed this tile: undoing would wipe out their work.
  if (selectedChanges !== seenChanges) {
    setSeenChanges(selectedChanges);
    history.clear();
  }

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
    if (undoStep) history.addStep();
    client.editTile(cell, content);
  };

  const change = (
    changes: Partial<NonNullable<TileContent>>,
    undoStep = true,
  ) => edit({ ...contentOrNew(), ...changes }, undoStep);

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
    <SidePanel
      client={client}
      label={t({ id: "editor.label" }, coordinates)}
      title={<FormattedMessage id="editor.title" values={coordinates} />}
      badges={[
        origin && <FormattedMessage id="editor.origin" />,
        !tile && <FormattedMessage id="editor.empty" />,
      ]}
      onClose={() => client.closeEditor()}
    >
      <div className={panel.body}>
        <div className={panel.canvasColumn} style={{ width: gridPx }}>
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
            history={history}
          />
          <p className={panel.hint}>
            {paintingHitbox ? (
              <FormattedMessage id="editor.hitboxHint" values={HITBOX} />
            ) : (
              <FormattedMessage id="editor.pickHint" />
            )}
          </p>
        </div>

        <div className={panel.side}>
          {paintingHitbox ? (
            <HitboxOptions tools={tools} />
          ) : (
            <ToolOptions tools={tools} />
          )}

          {layer === "top" ? (
            <section className={panel.section}>
              <label
                className={panel.toggle}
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
              <section className={panel.section}>
                <label className={panel.toggle}>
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
                <section className={panel.section}>
                  <label className={panel.toggle}>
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

          {item && (
            <section className={panel.section}>
              <h3 className={panel.heading}>
                <FormattedMessage id="editor.item" />
              </h3>
              <div className={styles.item}>
                <Thumbnail pixels={item.pixels} />
                <strong>{item.name}</strong>
              </div>
              <button
                className={`${ui.button} ${ui.danger}`}
                onClick={() => client.removeItem(cell)}
              >
                <FormattedMessage id="editor.removeItem" />
              </button>
            </section>
          )}
        </div>
      </div>

      <section className={styles.library}>
        <h3 className={panel.heading}>
          <FormattedMessage id={`editor.${layer}Library`} />{" "}
          <span className={panel.count}>{libraryItems.length}</span>
        </h3>
        {libraryItems.length === 0 ? (
          <p className={panel.empty}>
            <FormattedMessage id="editor.libraryEmpty" />
          </p>
        ) : (
          <ul className={panel.libraryGrid}>
            {libraryItems.map((item) => (
              <LibraryEntry
                key={item.id}
                item={item}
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

      <footer className={panel.footer}>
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
    </SidePanel>
  );
}

/** A hitbox has no colors: pixels block players or they don't. */
function HitboxOptions({ tools }: { tools: PaintTools }) {
  return (
    <section className={panel.section}>
      <h3 className={panel.heading}>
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
  onUse,
  onDelete,
}: {
  item: LibraryItem;
  onUse: () => void;
  onDelete: () => void;
}) {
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

  return (
    <li className={panel.entry}>
      <button
        className={panel.entryUse}
        onClick={onUse}
        title={title.filter(Boolean).join(" · ")}
      >
        <Thumbnail pixels={item.pixels} />
        <span className={panel.entryName}>{name}</span>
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
