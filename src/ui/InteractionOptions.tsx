import { useRef, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import {
  type Interaction,
  MAX_COORD,
  MAX_INTERACTION_TEXT,
} from "../../shared/protocol.ts";
import { isPortalTarget, overworldOf } from "../../shared/worlds.ts";
import styles from "./InteractionOptions.module.css";
import panel from "./SidePanel.module.css";
import ui from "./ui.module.css";

type Kind = Interaction["kind"] | null;
const KINDS: Kind[] = [null, "text", "portal"];

interface Props {
  /** There is a tile to interact with. */
  painted: boolean;
  walkable: boolean;
  interaction: Interaction | null;
  /** The world the tile is in. */
  world: string;
  /** Worlds to suggest as portal targets. */
  suggestions: string[];
  /** `newStep` is false while typing, which is one undo step. */
  onChange: (next: Interaction | null, newStep: boolean) => void;
}

/** What players can do with a tile: read a text, or go through a portal. */
export function InteractionOptions({
  painted,
  walkable,
  interaction,
  world,
  suggestions,
  onChange,
}: Props) {
  const { formatMessage: t } = useIntl();
  const kind: Kind = interaction?.kind ?? null;
  const typing = useRef(false);
  const type = (next: Interaction) => {
    onChange(next, !typing.current);
    typing.current = true;
  };

  const choose = (next: Kind) => {
    if (next === kind) return;
    typing.current = false;
    if (next === null) onChange(null, true);
    else if (next === "text") onChange({ kind: "text", text: "" }, true);
    // To the world it is in at first, which is always allowed.
    else onChange({ kind: "portal", world, x: 0, y: 0 }, true);
  };

  return (
    <section className={panel.section}>
      <h3 className={panel.heading}>
        <FormattedMessage id="editor.interaction" />
      </h3>
      <div className={styles.kinds} role="group">
        {KINDS.map((option) => (
          <button
            key={option ?? "none"}
            className={`${ui.button} ${ui.tool} ${styles.kind}`}
            aria-pressed={kind === option}
            disabled={!painted && option !== null}
            onClick={() => choose(option)}
          >
            <FormattedMessage id={`editor.interaction.${option ?? "none"}`} />
          </button>
        ))}
      </div>
      <p className={panel.hint}>
        <FormattedMessage
          id={
            !painted
              ? "editor.paintFirst"
              : walkable
                ? "editor.showsTextStanding"
                : "editor.showsTextFacing"
          }
        />
      </p>
      {interaction?.kind === "text" && (
        <textarea
          className={`${ui.input} ${styles.text}`}
          rows={3}
          maxLength={MAX_INTERACTION_TEXT}
          placeholder={t({ id: "editor.textPlaceholder" })}
          aria-label={t({ id: "editor.textLabel" })}
          value={interaction.text}
          onFocus={() => (typing.current = false)}
          onChange={(e) => type({ kind: "text", text: e.target.value })}
        />
      )}
      {interaction?.kind === "portal" && (
        <PortalTarget
          portal={interaction}
          world={world}
          suggestions={suggestions}
          onFocus={() => (typing.current = false)}
          onChange={type}
        />
      )}
    </section>
  );
}

type Portal = Extract<Interaction, { kind: "portal" }>;
type Draft = { world: string; x: string; y: string };

const draftOf = ({ world, x, y }: Portal): Draft => ({
  world,
  x: String(x),
  y: String(y),
});

const isCoord = (v: string) =>
  v.trim() !== "" &&
  Number.isInteger(Number(v)) &&
  Math.abs(Number(v)) <= MAX_COORD;

/** The portal the fields describe, or null while that isn't a valid one. */
function parseDraft(from: string, { world, x, y }: Draft): Portal | null {
  if (!isPortalTarget(from, world) || !isCoord(x) || !isCoord(y)) return null;
  return { kind: "portal", world, x: Number(x), y: Number(y) };
}

const samePortal = (a: Portal | null, b: Portal | null) =>
  a?.world === b?.world && a?.x === b?.x && a?.y === b?.y;

/**
 * Where a portal leads. Only a target the server takes reaches the tile; until
 * then the fields keep what is typed.
 */
function PortalTarget({
  portal,
  world,
  suggestions,
  onFocus,
  onChange,
}: {
  portal: Portal;
  world: string;
  suggestions: string[];
  onFocus: () => void;
  onChange: (next: Interaction) => void;
}) {
  const [draft, setDraft] = useState(() => draftOf(portal));
  // Undo, or someone else, changed the portal: show that instead.
  const [shown, setShown] = useState(portal);
  if (!samePortal(portal, shown)) {
    setShown(portal);
    if (!samePortal(portal, parseDraft(world, draft))) {
      setDraft(draftOf(portal));
    }
  }
  const valid = parseDraft(world, draft) !== null;

  const edit = (changes: Partial<Draft>) => {
    const next = { ...draft, ...changes };
    setDraft(next);
    const parsed = parseDraft(world, next);
    if (parsed) onChange(parsed);
  };

  return (
    <div className={styles.portal}>
      <label className={styles.field}>
        <span>
          <FormattedMessage id="editor.portalWorld" />
        </span>
        <input
          className={ui.input}
          list="portal-worlds"
          value={draft.world}
          spellCheck={false}
          autoCapitalize="off"
          onFocus={onFocus}
          onChange={(e) => edit({ world: e.target.value.trim().toLowerCase() })}
        />
        <datalist id="portal-worlds">
          {suggestions
            .filter((name) => isPortalTarget(world, name))
            .map((name) => (
              <option key={name} value={name} />
            ))}
        </datalist>
      </label>
      <div className={styles.cell}>
        <span>
          <FormattedMessage id="editor.portalCell" />
        </span>
        {(["x", "y"] as const).map((axis) => (
          <input
            key={axis}
            className={`${ui.input} ${styles.coord}`}
            type="number"
            step={1}
            value={draft[axis]}
            aria-label={axis}
            onFocus={onFocus}
            onChange={(e) => edit({ [axis]: e.target.value })}
          />
        ))}
      </div>
      <p className={valid ? panel.hint : styles.invalid}>
        <FormattedMessage
          id={valid ? "editor.portalHint" : "editor.portalInvalid"}
          values={{ world: overworldOf(world) }}
        />
      </p>
    </div>
  );
}
