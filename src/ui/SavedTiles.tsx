import { useSortable } from "@dnd-kit/react/sortable";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPlus } from "@fortawesome/sharp-solid-svg-icons";
import {
  type FormEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { FormattedMessage, useIntl } from "react-intl";

import {
  type LibraryItem,
  type LibraryKind,
  MAX_LIBRARY_NAME,
} from "../../shared/protocol.ts";
import { encodeTop, type TileContent } from "../game/GameClient.ts";
import { encodePixels } from "../game/pixels.ts";
import { type BasedOn, sameNamed } from "../game/savedTiles.ts";
import { onEscape } from "./escape.ts";
import styles from "./SavedTiles.module.css";
import panel from "./SidePanel.module.css";
import { Thumbnail } from "./Thumbnail.tsx";
import { TileSorting } from "./TileSorting.tsx";
import ui from "./ui.module.css";
import { useArmed } from "./useArmed.ts";

const KINDS: LibraryKind[] = ["whole", "bottom", "top"];
export type KindFilter = LibraryKind | "all";
const FILTERS: KindFilter[] = ["all", ...KINDS];

interface Props {
  library: LibraryItem[];
  /** The simple editor only knows whole tiles, and neither kinds nor changes. */
  simple: boolean;
  /** What is in the cell, to save it. */
  tile: TileContent;
  basedOn: BasedOn;
  filter: KindFilter;
  /** The one just used, if it replaced something painted. */
  replaced: LibraryItem | null;
  /** The one the tile comes from, if it has changed since. */
  changed: LibraryItem | null;
  onFilter: (filter: KindFilter) => void;
  onUse: (item: LibraryItem) => void;
  onUndo: () => void;
  onUpdate: (item: LibraryItem) => void;
  onSave: (name: string, kind: LibraryKind, replaces: number | null) => void;
  /** `item` goes to where `to` is. */
  onMove: (item: LibraryItem, to: LibraryItem) => void;
  onDelete: (item: LibraryItem) => void;
}

/** The tiles saved in this world, to put into the cell, and saving this one. */
export function SavedTiles({
  library,
  simple,
  tile,
  basedOn,
  filter,
  replaced,
  changed,
  onFilter,
  onUse,
  onUndo,
  onUpdate,
  onSave,
  onMove,
  onDelete,
}: Props) {
  const { formatMessage: t } = useIntl();
  const [saving, setSaving] = useState(false);
  // Nothing left to save, e.g. after undoing the first stroke.
  if (saving && !tile) setSaving(false);
  const items = library.filter(({ layer }) =>
    simple ? layer !== "top" : filter === "all" || layer === filter,
  );

  return (
    <section className={styles.saved}>
      <div className={styles.head}>
        <h3 className={panel.heading}>
          <FormattedMessage id="editor.saved" />
        </h3>
        {simple ? (
          <small className={styles.hint}>
            <FormattedMessage id="editor.savedClick" />
          </small>
        ) : (
          <div
            className={styles.filters}
            role="group"
            aria-label={t({ id: "editor.savedFilter" })}
          >
            {FILTERS.map((id) => (
              <button
                key={id}
                className={`${ui.button} ${ui.tool}`}
                aria-pressed={filter === id}
                onClick={() => onFilter(id)}
              >
                {id !== "all" && <KindMark kind={id} />}
                <FormattedMessage id={`editor.filter.${id}`} />
              </button>
            ))}
          </div>
        )}
        <span className={ui.spacer} />
        {!saving && (
          <button
            className={`${ui.button} ${ui.tool} ${styles.save}`}
            disabled={!tile}
            onClick={() => setSaving(true)}
          >
            <FontAwesomeIcon icon={faPlus} />
            <FormattedMessage id="editor.save" />
          </button>
        )}
      </div>

      {saving && tile && (
        <SaveForm
          library={library}
          simple={simple}
          tile={tile}
          basedOn={basedOn}
          onSave={(name, kind, replaces) => {
            onSave(name, kind, replaces);
            setSaving(false);
          }}
          onClose={() => setSaving(false)}
        />
      )}

      {replaced && (
        <div className={styles.note} role="status">
          <span>
            <FormattedMessage
              id="editor.savedReplaced"
              values={{ name: replaced.name }}
            />
          </span>
          <button
            className={`${ui.button} ${ui.tool}`}
            onClick={onUndo}
            title={t({ id: "editor.undoHint" })}
          >
            <FormattedMessage id="editor.undo" />
          </button>
        </div>
      )}
      {!simple && !saving && changed && (
        <ChangedNote key={changed.id} item={changed} onUpdate={onUpdate} />
      )}

      {items.length === 0 ? (
        <p className={panel.empty}>
          <FormattedMessage
            id={
              !simple && library.length > 0
                ? "editor.savedNoneOfKind"
                : "editor.savedEmpty"
            }
          />
        </p>
      ) : (
        <>
          <TileSorting
            className={panel.libraryGrid}
            items={items}
            onMove={onMove}
          >
            {items.map((item, index) => (
              <SavedTile
                key={item.id}
                item={item}
                index={index}
                simple={simple}
                current={item.id === basedOn.bottom || item.id === basedOn.top}
                onUse={() => onUse(item)}
                onDelete={() => onDelete(item)}
              />
            ))}
          </TileSorting>
          <p className={styles.hint}>
            <FormattedMessage
              id={
                simple
                  ? "editor.savedHint.simple"
                  : `editor.savedHint.${filter}`
              }
            />{" "}
            {items.length > 1 && <FormattedMessage id="editor.savedMove" />}
          </p>
        </>
      )}
    </section>
  );
}

function SavedTile({
  item,
  index,
  simple,
  current,
  onUse,
  onDelete,
}: {
  item: LibraryItem;
  index: number;
  simple: boolean;
  /** The tile, or a layer of it, comes from it. */
  current: boolean;
  onUse: () => void;
  onDelete: () => void;
}) {
  const { formatMessage: t } = useIntl();
  const { name, layer } = item;
  const [armed, setArmed] = useArmed();
  const { ref, handleRef } = useSortable({
    id: item.id,
    index,
    data: { name },
  });
  const title = [
    t({ id: `library.use.${simple ? "whole" : layer}` }, { name }),
    layer !== "top" && !item.walkable && t({ id: "library.notWalkable" }),
    item.createdBy && t({ id: "library.by" }, { name: item.createdBy }),
  ];

  return (
    <li ref={ref} className={panel.entry}>
      <button
        ref={handleRef}
        className={`${panel.entryUse} ${current ? styles.current : ""}`}
        aria-current={current}
        aria-roledescription={t({ id: "library.movable" })}
        onClick={onUse}
        title={title.filter(Boolean).join(" · ")}
      >
        <Thumbnail
          pixels={item.pixels}
          animation={item.animation}
          top={layer === "whole" ? item.top : null}
        />
        <span className={panel.entryName}>{name}</span>
      </button>
      {!simple && (
        <>
          <span
            className={styles.mark}
            title={t({ id: `editor.kind.${layer}` })}
          >
            <KindMark kind={layer} />
          </span>
          <button
            className={`${styles.delete} ${armed ? styles.armed : ""}`}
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
        </>
      )}
    </li>
  );
}

/** Which layers a saved tile has: the upper bar is above players. */
function KindMark({ kind }: { kind: LibraryKind }) {
  const bar = (y: number, filled: boolean) => (
    <rect
      x={1}
      y={y}
      width={10}
      height={4}
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
    />
  );
  return (
    <svg className={styles.kind} viewBox="0 0 12 12" aria-hidden>
      {bar(1, kind !== "bottom")}
      {bar(7, kind !== "top")}
    </svg>
  );
}

/** Saves the changes into the saved tile, after a second click. */
function ChangedNote({
  item,
  onUpdate,
}: {
  item: LibraryItem;
  onUpdate: (item: LibraryItem) => void;
}) {
  const [armed, setArmed] = useArmed(6000);
  const values = { name: item.name };
  return (
    <div className={styles.note}>
      <span>
        <FormattedMessage
          id={armed ? "editor.savedUpdateHint" : "editor.savedChanged"}
          values={values}
        />
      </span>
      <button
        className={`${ui.button} ${ui.tool} ${armed ? ui.danger : ""}`}
        onClick={() => {
          if (armed) onUpdate(item);
          setArmed(!armed);
        }}
      >
        <FormattedMessage
          id={armed ? "editor.savedOverwrite" : "editor.savedUpdate"}
          values={values}
        />
      </button>
    </div>
  );
}

function SaveForm({
  library,
  simple,
  tile,
  basedOn,
  onSave,
  onClose,
}: Pick<Props, "library" | "simple" | "basedOn" | "onSave"> & {
  tile: NonNullable<TileContent>;
  onClose: () => void;
}) {
  const { formatMessage: t } = useIntl();
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<LibraryKind>("whole");
  const [confirming, setConfirming] = useArmed(6000);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    // Not returned: in newer browsers it is a promise.
    void form.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const cancel = useEffectEvent(() => {
    onClose();
    return true;
  });
  useEffect(() => onEscape(() => cancel()), []);

  const choice = !simple && !!tile.top;
  // The simple editor always saves what it shows, which is the whole tile.
  const wanted = simple ? "whole" : tile.top ? chosen : "bottom";
  const name = text.trim();
  const overwritten = sameNamed(library, name, wanted, simple, basedOn);
  // A whole tile stays one, even if there is nothing above now.
  const kind =
    wanted === "bottom" && !choice && overwritten?.layer === "whole"
      ? "whole"
      : wanted;
  const oldKind =
    !simple && overwritten && overwritten.layer !== kind
      ? overwritten.layer
      : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name) return;
    if (overwritten && !confirming) setConfirming(true);
    else onSave(name, kind, overwritten?.id ?? null);
  };

  return (
    <form ref={form} className={styles.form} onSubmit={submit}>
      <div className={styles.nameRow}>
        <input
          className={ui.input}
          autoFocus
          placeholder={t({ id: "editor.savedNamePlaceholder" })}
          aria-label={t({ id: "editor.savedName" })}
          maxLength={MAX_LIBRARY_NAME}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setConfirming(false);
          }}
        />
        <button
          className={`${ui.button} ${confirming ? ui.danger : ui.primary}`}
          disabled={!name}
        >
          <FormattedMessage
            id={confirming ? "editor.savedOverwrite" : "editor.savedSave"}
          />
        </button>
        <button type="button" className={ui.button} onClick={onClose}>
          <FormattedMessage id="editor.savedCancel" />
        </button>
      </div>
      {choice && (
        <fieldset className={styles.kinds}>
          <legend>
            <FormattedMessage id="editor.savedWhat" />
          </legend>
          {KINDS.map((option) => (
            <label key={option}>
              <input
                type="radio"
                name="kind"
                checked={chosen === option}
                onChange={() => {
                  setChosen(option);
                  setConfirming(false);
                }}
              />
              <Preview tile={tile} kind={option} />
              <span>
                <strong>
                  <FormattedMessage id={`editor.kind.${option}`} />
                </strong>
                <small>
                  <FormattedMessage id={`editor.kind.${option}Hint`} />
                </small>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <p className={confirming ? styles.warning : styles.hint} role="status">
        <FormattedMessage
          id={
            confirming
              ? oldKind
                ? "editor.savedOverwriteKindHint"
                : "editor.savedOverwriteHint"
              : simple
                ? "editor.saveHint.simple"
                : choice
                  ? "editor.saveHint.choice"
                  : "editor.saveHint.ground"
          }
          values={{
            name,
            old: oldKind && t({ id: `editor.kind.${oldKind}` }),
            kind: t({ id: `editor.kind.${kind}` }),
          }}
        />
      </p>
    </form>
  );
}

/** What saving this kind would keep of the tile, standing still. */
function Preview({
  tile,
  kind,
}: {
  tile: NonNullable<TileContent>;
  kind: LibraryKind;
}) {
  const top = encodeTop(tile.top);
  if (kind === "top" && top) return <Thumbnail pixels={top.pixels} />;
  return (
    <Thumbnail
      pixels={encodePixels(tile.pixels)}
      top={kind === "whole" && top ? { ...top, animation: null } : null}
    />
  );
}
