import { type FormEvent, useEffect, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import { HITBOX } from "../../shared/movement.ts";
import {
  type Animation,
  DEFAULT_FPS,
  type Interaction,
  isOrigin,
  type Layer,
  type LibraryItem,
  MAX_FRAMES,
  MAX_LIBRARY_NAME,
} from "../../shared/protocol.ts";
import {
  type AnimationContent,
  decodeAnimation,
  encodeAnimation,
  framesOf,
} from "../game/animation.ts";
import {
  type Cell,
  decodeTop,
  type EditLayer,
  type GameClient,
  type TileContent,
  type TopContent,
} from "../game/GameClient.ts";
import {
  BLOCKED_COLOR,
  footLine,
  hitboxToPixels,
  pixelsToHitbox,
} from "../game/hitbox.ts";
import { colorAt, type Pixels, type Point } from "../game/paint.ts";
import {
  blankPixels,
  decodePixels,
  encodePixels,
  pixelsToCanvas,
  type Rgba,
  TRANSPARENT,
} from "../game/pixels.ts";
import { AnimationOptions, FrameStrip } from "./AnimationOptions.tsx";
import { InteractionOptions } from "./InteractionOptions.tsx";
import { LayerSelect } from "./LayerSelect.tsx";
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

/** How strong a layer is drawn while painting something else above it. */
const DIMMED = 0.4;
/** How strong the onion skin shows the frame before the one being painted. */
const ONION = 0.35;
const ONION_KEY = "pixelworld.onion";

type BasedOn = Record<Layer, number | null>;

// Helpers

/** A layer's pixels and its animation, as a tile and a library tile have them. */
type Picture = { pixels: Pixels; animation: AnimationContent | null };

const samePicture = (
  picture: Picture,
  pixels: string,
  animation: Animation | null,
) =>
  encodePixels(picture.pixels) === pixels &&
  JSON.stringify(encodeAnimation(picture.animation)) ===
    JSON.stringify(animation);

/** Whether the layer looks exactly as using the library tile makes it. */
function matchesLibraryTile(
  content: TileContent,
  item: LibraryItem,
  origin: boolean,
): boolean {
  if (!content) return false;
  if (item.layer === "top") {
    return (
      !!content.top && samePicture(content.top, item.pixels, item.animation)
    );
  }
  const walkable = origin || item.walkable;
  const hitbox = walkable ? null : item.hitbox;
  return (
    samePicture(content, item.pixels, item.animation) &&
    content.walkable === walkable &&
    (content.hitbox && encodePixels(content.hitbox)) === hitbox
  );
}

/** The layer with one of its frames replaced; the first is its pixels. */
function withFrame(picture: Picture, index: number, next: Pixels): Picture {
  const { pixels, animation } = picture;
  if (index === 0 || !animation) return { pixels: next, animation };
  const frames = animation.frames.with(index - 1, next);
  return { pixels, animation: { ...animation, frames } };
}

/** The frame a neighbor shows next to frame `index`: they loop at their own length. */
const frameOf = (picture: Picture, index: number): Pixels => {
  const frames = framesOf(picture.pixels, picture.animation);
  return frames[index % frames.length];
};
const canvasOf = (drawn: { canvases: HTMLCanvasElement[] }, index: number) =>
  drawn.canvases[index % drawn.canvases.length];

/**
 * Fills the canvas with the cell and its neighbors, the cell starting at
 * `offset`, as needed to paint a part of them.
 */
function drawSurroundings(
  ctx: CanvasRenderingContext2D,
  client: GameClient,
  cell: Cell,
  offset: number,
  view: EditLayer,
  /** Of the layer being painted; the neighbors show theirs at the same time. */
  frame: number,
  /** Draws the frame before it faintly over the cell. */
  onion: boolean,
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
      ctx.drawImage(canvasOf(tile, frame), x, y);
      ctx.globalAlpha = 1;
      if (view === "hitbox") {
        const pixels = hitboxToPixels(tile, size);
        ctx.drawImage(pixelsToCanvas(pixels, size), x, y);
      } else if (tile.top && view === "top") {
        ctx.drawImage(canvasOf(tile.top, frame), x, y);
      }
    }
  }
  const tile = client.getTile(cell.x, cell.y);
  const layer = view === "top" ? tile?.top : tile;
  if (onion && view !== "hitbox" && layer && layer.canvases.length > 1) {
    // Animations loop, so before the first frame comes the last one.
    const count = layer.canvases.length;
    ctx.globalAlpha = ONION;
    ctx.drawImage(layer.canvases[(frame + count - 1) % count], offset, offset);
    ctx.globalAlpha = 1;
  }
}

/** Without the canvases the world draws it with. */
const topContent = ({
  pixels,
  hideWhenUnder,
  animation,
}: TopContent): TopContent => ({ pixels, hideWhenUnder, animation });

// The editor

interface Props {
  client: GameClient;
  cell: Cell;
  tileSize: number;
  tilesVersion: number;
  selectedChanges: number;
  library: LibraryItem[];
  layer: EditLayer;
  newTopHides: boolean;
  /** Portal targets to suggest. */
  worldNames: string[];
}

/** What the editor paints in a cell: the origin and empty cells have no hitbox. */
function viewOf(client: GameClient, cell: Cell, layer: EditLayer) {
  const tile = client.getTile(cell.x, cell.y);
  const hitboxOff = isOrigin(cell.x, cell.y)
    ? "origin"
    : !tile
      ? "empty"
      : null;
  const view: EditLayer = layer === "hitbox" && hitboxOff ? "bottom" : layer;
  return { hitboxOff, view } as const;
}

/**
 * The tool and its settings stay while the editor is open, from cell to
 * cell; everything else, undo included, belongs to one cell.
 */
export function TileEditor(props: Props) {
  const { view } = viewOf(props.client, props.cell, props.layer);
  const tools = usePaintTools(
    view === "hitbox" ? "mask" : view === "top" ? "transparent" : "opaque",
    BLOCKED_COLOR,
  );
  const { x, y } = props.cell;
  return <CellEditor key={`${x},${y}`} {...props} tools={tools} />;
}

function CellEditor({
  client,
  cell,
  tileSize,
  tilesVersion,
  selectedChanges,
  library,
  layer,
  newTopHides,
  worldNames,
  tools,
}: Props & { tools: PaintTools }) {
  const origin = isOrigin(cell.x, cell.y);
  // The world is the only copy of the tile; there is no separate draft.
  const tile = client.getTile(cell.x, cell.y);
  const { hitboxOff, view } = viewOf(client, cell, layer);
  /** The hitbox belongs to the bottom layer, also in the library. */
  const pictureLayer: Layer = view === "top" ? "top" : "bottom";
  // An empty cell isn't walkable, but usually should be once it is painted.
  const walkable = origin || (tile?.walkable ?? true);
  const blocksPartly = !walkable && !!tile?.hitbox;
  const interaction = tile?.interaction ?? null;
  const item = client.getItemAt(cell.x, cell.y);
  const hideWhenUnder = tile?.top?.hideWhenUnder ?? newTopHides;
  const { formatMessage: t } = useIntl();
  const [libraryName, setLibraryName] = useState("");
  /**
   * The library tile each layer was last painted with, which can be updated
   * with the changes made since. Undo steps bring it back too.
   */
  const [basedOn, setBasedOn] = useState<BasedOn>({ bottom: null, top: null });
  /** A name just saved under, to base the layer on once the server has it. */
  const [savedName, setSavedName] = useState<string | null>(null);
  /** A library tile that replaced what was painted, which undo brings back. */
  const [replacedBy, setReplacedBy] = useState<number | null>(null);
  const [confirmOverwrite, setConfirmOverwrite] = useArmed(6000);
  const [confirmUpdate, setConfirmUpdate] = useArmed(6000);
  const [confirmRemove, setConfirmRemove] = useArmed();
  const [seenChanges, setSeenChanges] = useState(selectedChanges);
  const cellSize = useCellSize(tileSize);
  /** The frame being painted, per layer. */
  const [frames, setFrames] = useState<Record<Layer, number>>({
    bottom: 0,
    top: 0,
  });
  const [onion, setOnion] = useState(
    () => localStorage.getItem(ONION_KEY) !== "off",
  );
  const picture: Picture | null =
    pictureLayer === "top" ? (tile?.top ?? null) : (tile ?? null);
  const frameCount = picture ? 1 + (picture.animation?.frames.length ?? 0) : 1;
  // Undo or another player can take frames away.
  const frame = Math.min(frames[pictureLayer], frameCount - 1);
  const selectFrame = (index: number) =>
    setFrames({ ...frames, [pictureLayer]: index });

  const libraryItems = library.filter((item) => item.layer === pictureLayer);
  const sameName = libraryItems.filter(
    ({ name }) => name === libraryName.trim(),
  );
  const overwritten =
    sameName.find(({ id }) => id === basedOn[pictureLayer]) ?? sameName.at(0);
  const canSave = pictureLayer === "top" ? !!tile?.top : !!tile;
  const matches = (item: LibraryItem) =>
    matchesLibraryTile(tile ?? null, item, origin);
  const saved = libraryItems.find(
    (item) => item.name === savedName && matches(item),
  );
  if (saved) {
    setSavedName(null);
    if (basedOn[pictureLayer] !== saved.id) {
      setBasedOn({ ...basedOn, [pictureLayer]: saved.id });
    }
  }
  const base = libraryItems.find(({ id }) => id === basedOn[pictureLayer]);
  const baseChanged = canSave && !!base && !matches(base);

  // Actions

  // Handlers read the cell from the client, because a fast stroke can fire
  // several events before React renders again.
  const currentContent = (): TileContent =>
    client.getTile(cell.x, cell.y) ?? null;
  // Every edit goes straight into the world, so undo steps are whole cells.
  const history = useHistory(
    () => ({ content: currentContent(), basedOn }),
    (step) => {
      client.editTile(cell, step.content);
      setBasedOn(step.basedOn);
    },
  );
  // Until the tile changes again or that step is undone.
  const replaced = libraryItems.find(({ id }) => id === replacedBy);
  const showReplaced =
    !!replaced &&
    basedOn[pictureLayer] === replaced.id &&
    matches(replaced) &&
    history.canUndo;
  // Another player changed this tile: undoing would wipe out their work.
  if (selectedChanges !== seenChanges) {
    setSeenChanges(selectedChanges);
    history.clear();
  }

  const contentOrNew = (): NonNullable<TileContent> =>
    currentContent() ?? {
      pixels: blankPixels(tileSize),
      animation: null,
      walkable,
      hitbox: null,
      interaction: null,
      top: null,
    };
  const currentPixels = () => {
    const content = contentOrNew();
    if (view === "hitbox") return hitboxToPixels(content, tileSize);
    if (view === "bottom") return frameOf(content, frame);
    const { top } = content;
    return top ? frameOf(top, frame) : blankPixels(tileSize, TRANSPARENT);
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
  };

  const changeInteraction = (next: Interaction | null, undoStep = true) => {
    if (tile) change({ interaction: next }, undoStep);
  };

  const changeHideWhenUnder = (next: boolean) => {
    client.setNewTopHides(next);
    const top = currentContent()?.top;
    if (top) change({ top: { ...topContent(top), hideWhenUnder: next } });
  };

  // Animation, of the layer being painted

  const currentPicture = (): Picture | null => {
    const content = currentContent();
    return pictureLayer === "top" ? (content?.top ?? null) : content;
  };

  /** Changes the pixels and frames of the layer, if it is there. */
  const changePicture = (next: Picture, undoStep = true) => {
    const content = currentContent();
    if (pictureLayer === "bottom") {
      if (content) change(next, undoStep);
    } else if (content?.top) {
      change({ top: { ...topContent(content.top), ...next } }, undoStep);
    }
  };

  /** Null takes the animation away, and the frames after the first. */
  const changeAnimation = (
    animation: AnimationContent | null,
    undoStep = true,
  ) => {
    const current = currentPicture();
    if (current) changePicture({ pixels: current.pixels, animation }, undoStep);
  };

  const toggleAnimation = (on: boolean) => {
    changeAnimation(on ? { fps: DEFAULT_FPS, frames: [] } : null);
    selectFrame(0);
  };

  /** A copy of the last frame, at the end. */
  const addFrame = () => {
    const current = currentPicture();
    if (!current?.animation || frameCount >= MAX_FRAMES) return;
    const all = framesOf(current.pixels, current.animation);
    const frames = [...current.animation.frames, all.at(-1)!.slice()];
    changeAnimation({ ...current.animation, frames });
    selectFrame(frames.length);
  };

  const deleteFrame = (index: number) => {
    const current = currentPicture();
    if (!current?.animation || frameCount < 2) return;
    const [pixels, ...frames] = framesOf(
      current.pixels,
      current.animation,
    ).toSpliced(index, 1);
    changePicture({ pixels, animation: { ...current.animation, frames } });
    selectFrame(Math.max(0, index - 1));
  };

  const changeFps = (fps: number, undoStep: boolean) => {
    const animation = currentPicture()?.animation;
    if (animation) changeAnimation({ ...animation, fps }, undoStep);
  };

  const changeOnion = (next: boolean) => {
    setOnion(next);
    localStorage.setItem(ONION_KEY, next ? "on" : "off");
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
    // Painted work is replaced, not a layer just as some library tile left it.
    const before = currentContent();
    const previous = library.find(({ id }) => id === basedOn[item.layer]);
    const painted = item.layer === "top" ? !!before?.top : !!before;
    const replacesWork =
      painted &&
      !matchesLibraryTile(before, item, origin) &&
      !(previous && matchesLibraryTile(before, previous, origin));
    setReplacedBy(replacesWork ? item.id : null);
    setFrames({ ...frames, [item.layer]: 0 });
    if (item.layer === "top") {
      change({ top: decodeTop(item) });
    } else {
      const walkable = origin || item.walkable;
      change({
        pixels: decodePixels(item.pixels),
        animation: decodeAnimation(item.animation),
        walkable,
        hitbox: walkable || !item.hitbox ? null : decodePixels(item.hitbox),
      });
    }
    client.useLibraryTile(item.id);
    setBasedOn({ ...basedOn, [item.layer]: item.id });
    setConfirmUpdate(false);
  };
  // A double click on this cell while it is empty applies one.
  useEffect(() => {
    client.setLibraryTileHandler((target, item) => {
      if (target.x !== cell.x || target.y !== cell.y) return false;
      if (!client.getTile(cell.x, cell.y)) loadLibraryTile(item);
      return true;
    });
    return () => client.setLibraryTileHandler(null);
  });

  /** Saves the changes into the library tile this layer is based on. */
  const updateBase = () => {
    if (!base || !baseChanged) return;
    if (!confirmUpdate) {
      setConfirmUpdate(true);
      return;
    }
    client.saveToLibrary(base.name, pictureLayer, contentOrNew(), base.id);
    setConfirmUpdate(false);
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
    client.saveToLibrary(
      name,
      pictureLayer,
      contentOrNew(),
      overwritten?.id ?? null,
    );
    setSavedName(name);
    changeLibraryName("");
  };

  // Painting

  const paint = (pixels: Pixels, undoStep: boolean) => {
    if (view === "hitbox") return change(pixelsToHitbox(pixels), undoStep);
    const content = contentOrNew();
    if (view === "bottom") {
      return change(withFrame(content, frame, pixels), undoStep);
    }
    const top = content.top
      ? topContent(content.top)
      : { pixels, hideWhenUnder: newTopHides, animation: null };
    change({ top: { ...top, ...withFrame(top, frame, pixels) } }, undoStep);
  };

  /** The color of a pixel of this tile or, outside of it, of a neighboring one. */
  const worldColorAt = ({ x, y }: Point): Rgba => {
    const dx = Math.floor(x / tileSize);
    const dy = Math.floor(y / tileSize);
    const source = client.getTile(cell.x + dx, cell.y + dy);
    if (!source) return [0, 0, 0, 255];
    const inSource = { x: x - dx * tileSize, y: y - dy * tileSize };
    if (view === "top" && source.top) {
      const color = colorAt(frameOf(source.top, frame), inSource);
      if (color[3] > 0) return color;
    }
    return colorAt(frameOf(source, frame), inSource);
  };

  // Layout

  const coordinates = { x: String(cell.x), y: String(cell.y) };
  const gridPx = (tileSize + 2) * cellSize;
  /** Where players switch from behind the top layer to in front of it. */
  const foot = view === "top" && tile ? footLine(tile, tileSize) : null;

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
          <PaintCanvas
            tools={tools}
            tileSize={tileSize}
            cellSize={cellSize}
            blank={view === "top" ? !tile?.top : !tile}
            getPixels={currentPixels}
            onPaint={paint}
            colorAt={worldColorAt}
            draw={(ctx) =>
              drawSurroundings(ctx, client, cell, 1, view, frame, onion)
            }
            version={`${tilesVersion} ${view} ${frame} ${onion}`}
            target={view}
            guide={foot}
            history={history}
          />
          {view !== "hitbox" && picture?.animation && (
            <FrameStrip
              frames={framesOf(picture.pixels, picture.animation)}
              tileSize={tileSize}
              selected={frame}
              onSelect={selectFrame}
              onAdd={addFrame}
              onDelete={() => deleteFrame(frame)}
            />
          )}
          <p className={panel.hint}>
            {view === "hitbox" ? (
              <FormattedMessage id="editor.hitboxHint" values={HITBOX} />
            ) : (
              <FormattedMessage id="editor.pickHint" />
            )}
          </p>
          {view === "top" && (
            <p className={panel.hint}>
              <FormattedMessage
                id={foot === null ? "editor.topAlways" : "editor.topStanding"}
              />
            </p>
          )}
        </div>

        <div className={panel.side}>
          {view !== "hitbox" && <ToolOptions tools={tools} />}

          <LayerSelect
            layer={view}
            hitboxOff={hitboxOff}
            onChange={(id) => {
              const next = id === "top" ? "top" : "bottom";
              if (next !== pictureLayer) changeLibraryName("");
              setSavedName(null);
              client.setLayer(id);
            }}
          />

          {view !== "hitbox" && (
            <AnimationOptions
              animation={picture?.animation ?? null}
              painted={!!picture}
              onion={onion}
              onToggle={toggleAnimation}
              onFps={changeFps}
              onOnion={changeOnion}
            />
          )}

          {view === "top" && (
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
          )}

          {view === "hitbox" && (
            <section className={panel.section}>
              <label className={panel.toggle}>
                <input
                  ref={(input) => {
                    if (input) input.indeterminate = blocksPartly;
                  }}
                  type="checkbox"
                  checked={walkable}
                  onChange={(e) => changeWalkable(e.target.checked)}
                />
                <span>
                  <strong>
                    <FormattedMessage id="editor.walkable" />
                  </strong>
                  <small>
                    <FormattedMessage
                      id={
                        walkable
                          ? "editor.walkableOn"
                          : blocksPartly
                            ? "editor.walkablePartly"
                            : "editor.walkableOff"
                      }
                    />
                  </small>
                </span>
              </label>
            </section>
          )}

          {view === "bottom" && (
            <InteractionOptions
              painted={!!tile}
              walkable={walkable}
              interaction={interaction}
              world={client.worldName}
              suggestions={worldNames}
              onChange={changeInteraction}
            />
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
          <FormattedMessage id={`editor.${pictureLayer}Library`} />{" "}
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
                current={item.id === basedOn[pictureLayer]}
                onUse={() => loadLibraryTile(item)}
                onDelete={() => client.deleteFromLibrary(item.id)}
              />
            ))}
          </ul>
        )}
        {showReplaced && (
          <div className={styles.libraryNote} role="status">
            <span>
              <FormattedMessage
                id="editor.libraryReplaced"
                values={{ name: replaced.name }}
              />
            </span>
            <button
              className={`${ui.button} ${ui.tool}`}
              onClick={history.undo}
              title={t({ id: "editor.undoHint" })}
            >
              <FormattedMessage id="editor.undo" />
            </button>
          </div>
        )}
        {baseChanged && (
          <div className={`${styles.libraryNote} ${styles.saveRow}`}>
            <span className={styles.changedFrom}>
              <FormattedMessage
                id="editor.libraryChanged"
                values={{ name: base.name }}
              />
            </span>
            <button
              className={`${ui.button} ${confirmUpdate ? ui.danger : ""}`}
              onClick={updateBase}
            >
              <FormattedMessage
                id={
                  confirmUpdate
                    ? "editor.libraryOverwrite"
                    : "editor.libraryUpdate"
                }
              />
            </button>
            {confirmUpdate && (
              <p className={styles.warning} role="alert">
                <FormattedMessage
                  id="editor.libraryUpdateHint"
                  values={{ name: base.name }}
                />
              </p>
            )}
          </div>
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

function LibraryEntry({
  item,
  current,
  onUse,
  onDelete,
}: {
  item: LibraryItem;
  /** The layer was painted with it. */
  current: boolean;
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
        className={`${panel.entryUse} ${current ? styles.current : ""}`}
        aria-current={current}
        onClick={onUse}
        title={title.filter(Boolean).join(" · ")}
      >
        <Thumbnail pixels={item.pixels} animation={item.animation} />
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
