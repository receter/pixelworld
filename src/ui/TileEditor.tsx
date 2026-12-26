import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faCheck,
  faCircleInfo,
  faTrashCan,
} from "@fortawesome/sharp-solid-svg-icons";
import { useEffect, useRef, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import { HITBOX } from "../../shared/movement.ts";
import {
  DEFAULT_FPS,
  type Interaction,
  isOrigin,
  type Layer,
  type LibraryItem,
  type LibraryKind,
  MAX_FRAMES,
} from "../../shared/protocol.ts";
import {
  type AnimationContent,
  framesOf,
  paintEveryFrame,
} from "../game/animation.ts";
import { type EditorMode, paintedLayer } from "../game/editorMode.ts";
import type {
  Cell,
  EditLayer,
  GameClient,
  TileContent,
  TopContent,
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
  pixelsToCanvas,
  type Rgba,
  TRANSPARENT,
} from "../game/pixels.ts";
import {
  type BasedOn,
  basedOnNext,
  matchesSaved,
  type Picture,
  replacesWork,
  withSaved,
} from "../game/savedTiles.ts";
import { AnimationOptions, FrameStrip } from "./AnimationOptions.tsx";
import { BrushSizes } from "./BrushBar.tsx";
import { ColorPicker } from "./ColorPicker.tsx";
import { useEditorMode, useEditorTips } from "./editorMode.ts";
import { Fold } from "./Fold.tsx";
import { InteractionOptions } from "./InteractionOptions.tsx";
import { LayerSwitch, LayerTabs } from "./LayerTabs.tsx";
import { PaintCanvas, type PaintCanvasHandle } from "./PaintCanvas.tsx";
import { type KindFilter, SavedTiles } from "./SavedTiles.tsx";
import panel from "./SidePanel.module.css";
import { SidePanel } from "./SidePanel.tsx";
import { Thumbnail } from "./Thumbnail.tsx";
import styles from "./TileEditor.module.css";
import { ToolButtons } from "./ToolButtons.tsx";
import { ToolOptions } from "./ToolOptions.tsx";
import ui from "./ui.module.css";
import { useArmed } from "./useArmed.ts";
import { useCellSize } from "./useCellSize.ts";
import { useHistory } from "./useHistory.ts";
import { type PaintTools, usePaintTools } from "./usePaintTools.ts";
import type { OnPaint } from "./useSelection.ts";
import { type Walk, WalkOptions } from "./WalkOptions.tsx";

/** How strong a layer is drawn while painting something else above it. */
const DIMMED = 0.4;
/** How strong the frame before the one being painted shows. */
const ONION = 0.35;
const ONION_KEY = "pixelworld.onion";

/** Next to the canvas: the tools and options. */
const SIDE_WIDTH = 282;

// Helpers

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

/** What to paint in a cell, of the layer that is chosen. */
function viewOf(
  client: GameClient,
  cell: Cell,
  layer: EditLayer,
  mode: EditorMode,
) {
  const tile = client.getTile(cell.x, cell.y);
  const origin = isOrigin(cell.x, cell.y);
  const off = !tile ? "empty" : origin ? "origin" : null;
  return { off, view: paintedLayer(tile, origin, layer, mode) } as const;
}

/** The sections that can be opened. */
type Section = "animation" | "above" | "walk" | "interaction";

/** What stays while the editor is open, from cell to cell. */
interface Session {
  tools: PaintTools;
  mode: EditorMode;
  setMode: (mode: EditorMode) => void;
  tips: boolean;
  hideTips: () => void;
  open: Section[];
  toggle: (section: Section) => void;
  filter: KindFilter;
  setFilter: (filter: KindFilter) => void;
}

/**
 * The tool and its settings, the mode and what is open stay while the editor is
 * open, from cell to cell; everything else, undo included, belongs to one cell.
 */
export function TileEditor(props: Props) {
  const [mode, setMode] = useEditorMode();
  const [tips, hideTips] = useEditorTips();
  const [open, setOpen] = useState<Section[]>([]);
  const [filter, setFilter] = useState<KindFilter>("all");
  const { view } = viewOf(props.client, props.cell, props.layer, mode);
  const tools = usePaintTools(
    view === "hitbox" ? "mask" : view === "top" ? "transparent" : "opaque",
    BLOCKED_COLOR,
    mode === "simple",
  );
  const toggle = (section: Section) =>
    setOpen((all) =>
      all.includes(section)
        ? all.filter((other) => other !== section)
        : [...all, section],
    );
  const { x, y } = props.cell;
  return (
    <CellEditor
      key={`${x},${y}`}
      {...props}
      {...{ tools, mode, setMode, tips, hideTips }}
      {...{ open, toggle, filter, setFilter }}
    />
  );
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
  mode,
  setMode,
  tips,
  hideTips,
  open,
  toggle,
  filter,
  setFilter,
}: Props & Session) {
  const simple = mode === "simple";
  const origin = isOrigin(cell.x, cell.y);
  // The world is the only copy of the tile; there is no separate draft.
  const tile = client.getTile(cell.x, cell.y);
  const { off, view } = viewOf(client, cell, layer, mode);
  /** The solid area belongs to the ground, also in saved tiles. */
  const pictureLayer: Layer = view === "top" ? "top" : "bottom";
  /** For an empty cell, chosen before it is painted. */
  const [newWalkable, setNewWalkable] = useState(true);
  const walkable = origin || (tile?.walkable ?? newWalkable);
  const walk: Walk = walkable ? "over" : tile?.hitbox ? "partly" : "bump";
  const interaction = tile?.interaction ?? null;
  const item = client.getItemAt(cell.x, cell.y);
  const hideWhenUnder = tile?.top?.hideWhenUnder ?? newTopHides;
  const { formatMessage: t, formatList } = useIntl();
  /**
   * The saved tile each layer was last painted with, which can be updated with
   * the changes made since. Undo steps bring it back too.
   */
  const [basedOn, setBasedOn] = useState<BasedOn>({ bottom: null, top: null });
  /** Just saved, to base the tile on it once the server has it. */
  const [saved, setSaved] = useState<{
    name: string;
    kind: LibraryKind;
  } | null>(null);
  /** The saved tile that replaced what was painted, if it was the last step. */
  const [replacedBy, setReplacedBy] = useState<number | null>(null);
  const [confirmRemove, setConfirmRemove] = useArmed(5000);
  const [seenChanges, setSeenChanges] = useState(selectedChanges);
  const cellSize = useCellSize(tileSize);
  const canvasRef = useRef<PaintCanvasHandle>(null);
  /** The frames that simple paints too, as they were before the stroke. */
  const framesBefore = useRef<Pixels[]>([]);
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
  const allFrames = picture
    ? framesOf(picture.pixels, picture.animation)
    : [blankPixels(tileSize, ...(pictureLayer === "top" ? [TRANSPARENT] : []))];
  // Undo or another player can take frames away. Simple knows no frames.
  const frame = simple
    ? 0
    : Math.min(frames[pictureLayer], allFrames.length - 1);
  const selectFrame = (index: number) =>
    setFrames({ ...frames, [pictureLayer]: index });

  const matches = (item: LibraryItem) =>
    matchesSaved(tile ?? null, item, origin);
  const savedItem =
    saved &&
    library.find(
      (item) =>
        item.name === saved.name && item.layer === saved.kind && matches(item),
    );
  if (savedItem) {
    setSaved(null);
    setBasedOn(basedOnNext(basedOn, savedItem, false));
  }
  const base = library.find(({ id }) => id === basedOn[pictureLayer]);
  const changed =
    base && tile && (tile.top || base.layer !== "top") && !matches(base)
      ? base
      : null;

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
      setReplacedBy(null);
    },
  );
  const replaced =
    (history.canUndo && library.find(({ id }) => id === replacedBy)) || null;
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
    setReplacedBy(null);
    // The layer chosen for other cells may only now be there in this one:
    // stay on the one being painted.
    if (layer !== view) client.setLayer(view, false);
    client.editTile(cell, content);
  };

  const change = (
    changes: Partial<NonNullable<TileContent>>,
    undoStep = true,
  ) => edit({ ...contentOrNew(), ...changes }, undoStep);

  // What is being moved can't stay: the other mode has its own canvas, and the
  // solid area is no picture.
  const changeMode = (next: EditorMode) => {
    canvasRef.current?.place();
    setMode(next);
  };
  const changeLayer = (next: EditLayer) => {
    if (next === "hitbox") canvasRef.current?.place();
    client.setLayer(next);
  };

  const changeWalk = (next: Walk) => {
    if (next === "partly") {
      if (simple || !tile) return;
      // The solid area is painted on its tab: added to what is free, or freed
      // from what is all solid.
      changeLayer("hitbox");
      tools.setTool(walk === "bump" ? "eraser" : "pencil");
      return;
    }
    if (tile) change({ walkable: next === "over", hitbox: null });
    else setNewWalkable(next === "over");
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

  /** Keeps the first frame. */
  const stopAnimating = () => {
    changeAnimation(null);
    selectFrame(0);
  };

  /** A copy of the last frame, at the end. The second one animates the layer. */
  const addFrame = () => {
    const current = currentPicture();
    if (!current || allFrames.length >= MAX_FRAMES) return;
    const all = framesOf(current.pixels, current.animation);
    const fps = current.animation?.fps ?? DEFAULT_FPS;
    const frames = [...all.slice(1), all.at(-1)!.slice()];
    changeAnimation({ fps, frames });
    selectFrame(frames.length);
  };

  const deleteFrame = (index: number) => {
    const current = currentPicture();
    if (!current?.animation || allFrames.length < 2) return;
    const [pixels, ...frames] = framesOf(
      current.pixels,
      current.animation,
    ).toSpliced(index, 1);
    const animation = frames.length ? { ...current.animation, frames } : null;
    changePicture({ pixels, animation });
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

  // The interaction stays: it belongs to the place, not to how it looks.
  const applySaved = (item: LibraryItem) => {
    const before = currentContent();
    const bases = library.filter(
      ({ id }) => id === basedOn.bottom || id === basedOn.top,
    );
    const lost = replacesWork(before, item, bases, origin, simple);
    setFrames({ bottom: 0, top: 0 });
    edit(withSaved(contentOrNew(), item, origin, simple));
    setReplacedBy(lost ? item.id : null);
    client.useLibraryTile(item.id);
    setBasedOn(basedOnNext(basedOn, item, simple));
  };
  // A double click on this cell while it is empty applies one.
  useEffect(() => {
    client.setLibraryTileHandler((target, item) => {
      if (target.x !== cell.x || target.y !== cell.y) return false;
      if (!client.getTile(cell.x, cell.y)) applySaved(item);
      return true;
    });
    return () => client.setLibraryTileHandler(null);
  });

  const save = (name: string, kind: LibraryKind, replaces: number | null) => {
    client.saveToLibrary(name, kind, contentOrNew(), replaces);
    setSaved({ name, kind });
  };

  // Painting

  // Simple shows no frames, so what is painted there shows in all of them.
  const painted = (
    picture: Picture,
    pixels: Pixels,
    touched: ReadonlySet<number>,
    restored?: ReadonlySet<number>,
  ) =>
    simple
      ? paintEveryFrame(
          picture,
          pixels,
          touched,
          restored,
          framesBefore.current,
        )
      : withFrame(picture, frame, pixels);
  const otherFrames = () =>
    (simple && currentPicture()?.animation?.frames) || [];

  const paint: OnPaint = (pixels, undoStep, touched, restored) => {
    if (undoStep) framesBefore.current = otherFrames();
    if (view === "hitbox") return change(pixelsToHitbox(pixels), undoStep);
    const content = contentOrNew();
    if (view === "bottom") {
      return change(painted(content, pixels, touched, restored), undoStep);
    }
    const top = content.top
      ? topContent(content.top)
      : { pixels, hideWhenUnder: newTopHides, animation: null };
    const next = painted(top, pixels, touched, restored);
    change({ top: { ...top, ...next } }, undoStep);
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
  const canvasWidth = Math.max(300, gridPx);
  /** Where players switch from behind the top layer to in front of it. */
  const foot = view === "top" && tile ? footLine(tile, tileSize) : null;
  const animated = allFrames.length > 1 ? (picture?.animation ?? null) : null;
  const fold = (section: Section) => ({
    open: open.includes(section),
    onToggle: () => toggle(section),
  });

  /** What Simple doesn't show of the tile, except the layer above. */
  const frameCount = Math.max(
    1 + (tile?.animation?.frames.length ?? 0),
    1 + (tile?.top?.animation?.frames.length ?? 0),
  );
  const more = [
    walk === "partly" && t({ id: "editor.more.solid" }),
    frameCount > 1 && t({ id: "editor.more.animation" }, { count: frameCount }),
    interaction && t({ id: `editor.more.${interaction.kind}` }),
  ].filter((part) => typeof part === "string");

  const canvas = (
    <PaintCanvas
      ref={canvasRef}
      tools={tools}
      tileSize={tileSize}
      cellSize={cellSize}
      blank={view === "top" ? !tile?.top : !tile}
      getPixels={currentPixels}
      getOthers={otherFrames}
      onPaint={paint}
      colorAt={worldColorAt}
      draw={(ctx) =>
        drawSurroundings(ctx, client, cell, 1, view, frame, onion && !simple)
      }
      version={`${tilesVersion} ${view} ${frame} ${onion} ${simple}`}
      target={view}
      guide={simple ? null : foot}
      history={history}
    >
      {!tile && (
        <div className={styles.emptySpot}>
          <strong>
            <FormattedMessage id="editor.emptyTitle" />
          </strong>
          <span>
            <FormattedMessage id="editor.emptyHint" />
          </span>
        </div>
      )}
    </PaintCanvas>
  );
  const walkOptions = (
    <WalkOptions
      walk={walk}
      simple={simple}
      origin={origin}
      painted={!!tile}
      onChange={changeWalk}
    />
  );

  return (
    <SidePanel
      client={client}
      label={t({ id: "editor.label" }, coordinates)}
      header={
        <>
          <h2 className={panel.title}>
            <FormattedMessage id={tile ? "editor.tile" : "editor.emptySpot"} />
          </h2>
          <span
            className={panel.badge}
            title={t({ id: "editor.coordinatesHint" })}
          >
            <FormattedMessage id="editor.coordinates" values={coordinates} />
          </span>
          {origin && (
            <span className={panel.badge}>
              <FormattedMessage id="editor.origin" />
            </span>
          )}
          <ModeSwitch mode={mode} onChange={changeMode} />
        </>
      }
      onClose={() => client.closeEditor()}
      footer={
        <>
          <button
            className={`${ui.button} ${ui.danger} ${confirmRemove ? styles.armed : ""}`}
            onClick={remove}
            disabled={origin || !tile}
            title={t({
              id: origin ? "editor.removeOrigin" : "editor.removeHint",
            })}
          >
            <FontAwesomeIcon icon={faTrashCan} />
            <FormattedMessage
              id={confirmRemove ? "editor.removeConfirm" : "editor.remove"}
            />
          </button>
          <span className={ui.spacer} />
          {simple && tips && <Step number={3} />}
          <button
            className={`${ui.button} ${ui.primary}`}
            onClick={() => client.closeEditor()}
          >
            <FontAwesomeIcon icon={faCheck} />
            <FormattedMessage id="editor.done" />
          </button>
        </>
      }
    >
      <div
        className={styles.editor}
        style={{ width: canvasWidth + SIDE_WIDTH }}
      >
        <p className={styles.live}>
          <FormattedMessage id="editor.live" />
        </p>
        {simple && tips && <Tips onHide={hideTips} />}
        {simple && more.length > 0 && (
          <div className={styles.more} role="status">
            <FontAwesomeIcon icon={faCircleInfo} />
            <div>
              <strong>
                <FormattedMessage id="editor.moreTitle" />
              </strong>
              <span>
                <FormattedMessage
                  id="editor.moreText"
                  values={{ list: formatList(more, { type: "conjunction" }) }}
                />
              </span>
            </div>
            <button
              className={`${ui.button} ${ui.tool}`}
              onClick={() => changeMode("advanced")}
            >
              <FormattedMessage id="editor.moreShow" />
            </button>
          </div>
        )}

        {simple ? (
          <div className={styles.body}>
            <div className={styles.canvas} style={{ width: canvasWidth }}>
              {tile?.top && <LayerSwitch layer={view} onChange={changeLayer} />}
              {canvas}
            </div>
            <div className={styles.side}>
              <div className={styles.numbered}>
                {tips && <Step number={1} />}
                {/* With a layer above there is Erase too: two rows for both
                    layers, so nothing moves when switching them. */}
                <ToolButtons tools={tools} large columns={tile?.top ? 2 : 3} />
              </div>
              <BrushSizes tools={tools} />
              <ColorPicker tools={tools} />
              <section className={panel.section}>
                <h3 className={panel.heading}>
                  {tips && <Step number={2} />}
                  <FormattedMessage id="editor.walk" />
                </h3>
                {walkOptions}
              </section>
            </div>
          </div>
        ) : (
          <>
            <div>
              <LayerTabs layer={view} off={off} onChange={changeLayer} />
              <div className={`${styles.body} ${styles.layerBox}`}>
                <div className={styles.canvas} style={{ width: canvasWidth }}>
                  <ToolButtons tools={tools} />
                  {canvas}
                  {view === "hitbox" ? (
                    <p className={styles.noFrames}>
                      <FormattedMessage id="editor.solidFrames" />
                    </p>
                  ) : (
                    <FrameStrip
                      frames={allFrames}
                      tileSize={tileSize}
                      selected={frame}
                      painted={!!picture}
                      onSelect={selectFrame}
                      onAdd={addFrame}
                      onDelete={() => deleteFrame(frame)}
                    />
                  )}
                </div>
                <div className={styles.side}>
                  <ToolOptions tools={tools} />
                  {view === "hitbox" ? (
                    <section className={panel.section}>
                      <h3 className={panel.heading}>
                        <FormattedMessage id="editor.hitboxLayer" />
                      </h3>
                      <p className={styles.explain}>
                        <FormattedMessage id={`editor.solid.${walk}`} />
                      </p>
                      <p className={styles.explain}>
                        <FormattedMessage
                          id="editor.solidHint"
                          values={HITBOX}
                        />
                      </p>
                    </section>
                  ) : (
                    <Fold
                      title={<FormattedMessage id="editor.animation" />}
                      value={
                        animated ? (
                          <FormattedMessage
                            id="editor.animationValue"
                            values={{
                              count: allFrames.length,
                              fps: animated.fps,
                            }}
                          />
                        ) : (
                          <FormattedMessage id="editor.animationOff" />
                        )
                      }
                      {...fold("animation")}
                    >
                      <AnimationOptions
                        animation={animated}
                        onion={onion}
                        onStop={stopAnimating}
                        onFps={changeFps}
                        onOnion={changeOnion}
                      />
                    </Fold>
                  )}
                  {view === "top" && (
                    <Fold
                      title={<FormattedMessage id="editor.above" />}
                      value={
                        <FormattedMessage
                          id={
                            !tile?.top
                              ? "editor.above.none"
                              : hideWhenUnder
                                ? "editor.above.fades"
                                : "editor.above.stays"
                          }
                        />
                      }
                      {...fold("above")}
                    >
                      <label className={styles.check}>
                        <input
                          type="checkbox"
                          checked={hideWhenUnder}
                          onChange={(e) =>
                            changeHideWhenUnder(e.target.checked)
                          }
                        />
                        <span>
                          <FormattedMessage id="editor.hideWhenUnder" />
                          <small>
                            <FormattedMessage id="editor.hideWhenUnderHint" />
                          </small>
                        </span>
                      </label>
                      <p className={styles.explain}>
                        <FormattedMessage
                          id={
                            foot === null
                              ? "editor.topAlways"
                              : "editor.topStanding"
                          }
                        />
                      </p>
                      <button
                        className={`${ui.button} ${ui.tool} ${ui.danger}`}
                        disabled={!tile?.top}
                        onClick={() => change({ top: null })}
                      >
                        <FormattedMessage id="editor.removeTop" />
                      </button>
                    </Fold>
                  )}
                </div>
              </div>
            </div>

            <section className={panel.section}>
              <div className={styles.wholeHead}>
                <h3 className={panel.heading}>
                  <FormattedMessage id="editor.whole" />
                </h3>
                <small>
                  <FormattedMessage id="editor.wholeHint" />
                </small>
              </div>
              <div className={styles.whole}>
                <Fold
                  title={<FormattedMessage id="editor.walk" />}
                  value={<FormattedMessage id={`editor.walk.${walk}`} />}
                  {...fold("walk")}
                >
                  {walkOptions}
                </Fold>
                <Fold
                  title={<FormattedMessage id="editor.interaction" />}
                  value={
                    <FormattedMessage
                      id={
                        interaction?.kind !== "portal"
                          ? `editor.interaction.${interaction?.kind ?? "none"}`
                          : interaction.world === null
                            ? "editor.interaction.portalBack"
                            : "editor.interaction.portalTo"
                      }
                      values={{
                        world:
                          interaction?.kind === "portal"
                            ? interaction.world
                            : null,
                      }}
                    />
                  }
                  {...fold("interaction")}
                >
                  <InteractionOptions
                    painted={!!tile}
                    walkable={walkable}
                    interaction={interaction}
                    world={client.worldName}
                    suggestions={worldNames}
                    onChange={changeInteraction}
                  />
                </Fold>
              </div>
            </section>
          </>
        )}

        {item && (
          <section className={styles.item}>
            <Thumbnail pixels={item.pixels} />
            <span>
              <small>
                <FormattedMessage id="editor.item" />
              </small>
              <strong>{item.name}</strong>
            </span>
            <button
              className={`${ui.button} ${ui.tool} ${ui.danger}`}
              onClick={() => client.removeItem(cell)}
            >
              <FormattedMessage id="editor.removeItem" />
            </button>
          </section>
        )}

        <SavedTiles
          library={library}
          simple={simple}
          tile={tile ?? null}
          basedOn={basedOn}
          filter={filter}
          replaced={replaced}
          changed={changed}
          onFilter={setFilter}
          onUse={applySaved}
          onUndo={history.undo}
          onUpdate={(item) =>
            client.saveToLibrary(item.name, item.layer, contentOrNew(), item.id)
          }
          onSave={save}
          onMove={(item, to) => client.moveInLibrary(item.id, to.id)}
          onDelete={(item) => client.deleteFromLibrary(item.id)}
        />
      </div>
    </SidePanel>
  );
}

function ModeSwitch({
  mode,
  onChange,
}: {
  mode: EditorMode;
  onChange: (mode: EditorMode) => void;
}) {
  const { formatMessage: t } = useIntl();
  return (
    <div
      className={styles.modes}
      role="group"
      aria-label={t({ id: "editor.mode" })}
    >
      {(["simple", "advanced"] as const).map((id) => (
        <button
          key={id}
          className={`${ui.button} ${ui.tool}`}
          aria-pressed={mode === id}
          title={t({ id: `editor.${id}Hint` })}
          onClick={() => onChange(id)}
        >
          <FormattedMessage id={`editor.${id}`} />
        </button>
      ))}
    </div>
  );
}

/** The first steps, with numbers that are also at what they are about. */
function Tips({ onHide }: { onHide: () => void }) {
  return (
    <section className={styles.tips}>
      <strong>
        <FormattedMessage id="editor.tips" />
      </strong>
      <ol>
        <li>
          <FormattedMessage id="editor.tips.paint" />
        </li>
        <li>
          <FormattedMessage id="editor.tips.walk" />
        </li>
        <li>
          <FormattedMessage id="editor.tips.done" />
        </li>
      </ol>
      <div>
        <span>
          <FormattedMessage id="editor.tips.advanced" />
        </span>
        <button className={`${ui.button} ${ui.tool}`} onClick={onHide}>
          <FormattedMessage id="editor.tips.hide" />
        </button>
      </div>
    </section>
  );
}

const Step = ({ number }: { number: number }) => (
  <span className={styles.step} aria-hidden>
    {number}
  </span>
);
