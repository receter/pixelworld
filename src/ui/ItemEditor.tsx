import { type FormEvent, useRef, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import {
  type Item,
  ITEM_KINDS,
  type ItemKind,
  MAX_ITEM_NAME,
} from "../../shared/protocol.ts";
import type { GameClient } from "../game/GameClient.ts";
import { colorAt, type Pixels, type Point } from "../game/paint.ts";
import {
  blankPixels,
  decodePixels,
  pixelsToCanvas,
  type Rgba,
  TRANSPARENT,
} from "../game/pixels.ts";
import styles from "./Items.module.css";
import { PaintCanvas } from "./PaintCanvas.tsx";
import panel from "./SidePanel.module.css";
import { SidePanel } from "./SidePanel.tsx";
import { ToolOptions } from "./ToolOptions.tsx";
import ui from "./ui.module.css";
import { useArmed } from "./useArmed.ts";
import { useCellSize } from "./useCellSize.ts";
import { useHistory } from "./useHistory.ts";
import { usePaintTools } from "./usePaintTools.ts";

/** Width of the squares that show where the item is see-through, in its pixels. */
const CHECK = 4;

/** Fills the canvas with squares and draws the item on it, starting at 1, 1. */
function drawItem(ctx: CanvasRenderingContext2D, pixels: Pixels, size: number) {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, size + 2, size + 2);
  for (let y = 0; y < size; y += CHECK) {
    for (let x = 0; x < size; x += CHECK) {
      ctx.fillStyle = (x + y) % (CHECK * 2) ? "#55545f" : "#6b6a78";
      ctx.fillRect(x + 1, y + 1, CHECK, CHECK);
    }
  }
  ctx.drawImage(pixelsToCanvas(pixels, size), 1, 1);
}

interface Props {
  client: GameClient;
  items: Item[];
  /** Null for a new item. */
  id: number | null;
  tileSize: number;
  /** The server hasn't answered yet. */
  waiting: boolean;
  hidden: boolean;
}

/**
 * Draws a new item or changes one. Unlike tiles, items are only changed by
 * saving, because that changes them wherever they were placed.
 */
export function ItemEditor({
  client,
  items,
  id,
  tileSize,
  waiting,
  hidden,
}: Props) {
  const { formatMessage: t } = useIntl();
  // Only where the draft starts: later changes by others don't touch it.
  const [saved] = useState(() => items.find((item) => item.id === id));
  const [name, setName] = useState(saved?.name ?? "");
  const [kind, setKind] = useState<ItemKind>(saved?.kind ?? "pickup");
  const [pixels, setPixels] = useState(() =>
    saved ? decodePixels(saved.pixels) : blankPixels(tileSize, TRANSPARENT),
  );
  /** The same pixels, up to date even within a fast stroke. */
  const latest = useRef(pixels);
  const [version, setVersion] = useState(0);
  const [confirmDiscard, setConfirmDiscard] = useArmed();
  const tools = usePaintTools("transparent", TRANSPARENT);
  const cellSize = useCellSize(tileSize);

  const show = (next: Pixels) => {
    latest.current = next;
    setPixels(next);
    setVersion((v) => v + 1);
  };
  const history = useHistory(() => latest.current, show);

  const paint = (next: Pixels, newStep: boolean) => {
    if (newStep) history.addStep();
    show(next);
  };

  const pickableColorAt = (point: Point): Rgba | null => {
    const { x, y } = point;
    if (Math.min(x, y) < 0 || Math.max(x, y) >= tileSize) return null;
    const color = colorAt(latest.current, point);
    return color[3] > 0 ? color : null;
  };

  const changed =
    history.canUndo ||
    name !== (saved?.name ?? "") ||
    (saved && kind !== saved.kind);
  const visible = pixels.some((value, i) => i % 4 === 3 && value > 0);
  const canSave = name.trim() !== "" && visible && !waiting;
  const saveHint = !visible
    ? "items.drawFirst"
    : !name.trim()
      ? "items.nameFirst"
      : saved && "items.saveHint";

  const close = () => {
    if (changed && !confirmDiscard) setConfirmDiscard(true);
    else client.openItems(id);
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (canSave) client.saveItem(id, name.trim(), kind, pixels);
  };

  return (
    <SidePanel
      client={client}
      label={t({ id: saved ? "items.editTitle" : "items.createTitle" })}
      title={
        <FormattedMessage
          id={saved ? "items.editTitle" : "items.createTitle"}
        />
      }
      hidden={hidden}
      onClose={close}
    >
      <div className={panel.body}>
        <div
          className={panel.canvasColumn}
          style={{ width: (tileSize + 2) * cellSize }}
        >
          {/* Not while hidden, because it listens to keys. */}
          {!hidden && (
            <PaintCanvas
              tools={tools}
              tileSize={tileSize}
              cellSize={cellSize}
              blank={false}
              getPixels={() => latest.current}
              onPaint={paint}
              colorAt={pickableColorAt}
              draw={(ctx) => drawItem(ctx, pixels, tileSize)}
              version={String(version)}
              history={history}
            />
          )}
          <p className={panel.hint}>
            <FormattedMessage id="items.pickHint" />
          </p>
        </div>

        <div className={panel.side}>
          <ToolOptions tools={tools} />
          <section className={panel.section}>
            <h3 className={panel.heading}>
              <FormattedMessage id="items.kind" />
            </h3>
            {ITEM_KINDS.map((option) => (
              <label key={option} className={panel.toggle}>
                <input
                  type="radio"
                  name="kind"
                  checked={kind === option}
                  onChange={() => setKind(option)}
                />
                <span>
                  <strong>
                    <FormattedMessage id={`items.${option}`} />
                  </strong>
                  <small>
                    <FormattedMessage id={`items.${option}Hint`} />
                  </small>
                </span>
              </label>
            ))}
          </section>
        </div>
      </div>

      <form className={panel.footer} onSubmit={save}>
        <input
          className={`${ui.input} ${styles.name}`}
          placeholder={t({ id: "items.namePlaceholder" })}
          aria-label={t({ id: "items.name" })}
          maxLength={MAX_ITEM_NAME}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          type="button"
          className={`${ui.button} ${confirmDiscard ? ui.danger : ""}`}
          onClick={close}
        >
          <FormattedMessage
            id={confirmDiscard ? "items.discard" : "items.cancel"}
          />
        </button>
        <button
          className={`${ui.button} ${ui.primary}`}
          disabled={!canSave}
          title={saveHint && t({ id: saveHint })}
        >
          <FormattedMessage id="items.save" />
        </button>
      </form>
    </SidePanel>
  );
}
