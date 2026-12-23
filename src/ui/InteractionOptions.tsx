import { useRef, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import {
  type Interaction,
  MAX_INTERACTION_TEXT,
} from "../../shared/protocol.ts";
import {
  isPortalTarget,
  isSubworld,
  overworldOf,
} from "../../shared/worlds.ts";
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

  const step = (next: Interaction | null) => {
    typing.current = false;
    onChange(next, true);
  };
  const choose = (next: Kind) => {
    if (next === kind) return;
    if (next === null) step(null);
    else if (next === "text") step({ kind: "text", text: "" });
    // A subworld's portal leads back at first, others to the world they are
    // in, which is always allowed.
    else step({ kind: "portal", world: isSubworld(world) ? null : world });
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
          onSwitch={step}
        />
      )}
    </section>
  );
}

type Portal = Extract<Interaction, { kind: "portal" }>;

/**
 * Where a portal leads: the origin of a world, or in a subworld back to
 * where the player came in. Only a target the server takes reaches the
 * tile; until then the field keeps what is typed.
 */
function PortalTarget({
  portal,
  world,
  suggestions,
  onFocus,
  onChange,
  onSwitch,
}: {
  portal: Portal;
  world: string;
  suggestions: string[];
  onFocus: () => void;
  /** While typing a world. */
  onChange: (next: Interaction) => void;
  /** Between back and a world, which is one undo step. */
  onSwitch: (next: Interaction) => void;
}) {
  const back = portal.world === null;
  const [draft, setDraft] = useState(portal.world ?? world);
  // Undo, or someone else, changed the portal: show that instead.
  const [shown, setShown] = useState(portal.world);
  if (portal.world !== shown) {
    setShown(portal.world);
    if (portal.world !== null && portal.world !== draft) {
      setDraft(portal.world);
    }
  }
  const valid = isPortalTarget(world, draft);

  const edit = (next: string) => {
    setDraft(next);
    if (isPortalTarget(world, next)) onChange({ kind: "portal", world: next });
  };

  return (
    <div className={styles.portal}>
      {isSubworld(world) && (
        <div className={styles.kinds} role="group">
          <button
            className={`${ui.button} ${ui.tool} ${styles.kind}`}
            aria-pressed={back}
            onClick={() => !back && onSwitch({ kind: "portal", world: null })}
          >
            <FormattedMessage id="editor.portalBack" />
          </button>
          <button
            className={`${ui.button} ${ui.tool} ${styles.kind}`}
            aria-pressed={!back}
            onClick={() =>
              back && onSwitch({ kind: "portal", world: valid ? draft : world })
            }
          >
            <FormattedMessage id="editor.portalTo" />
          </button>
        </div>
      )}
      {back ? (
        <p className={panel.hint}>
          <FormattedMessage
            id="editor.portalBackHint"
            values={{ world: overworldOf(world) }}
          />
        </p>
      ) : (
        <PortalWorld
          draft={draft}
          valid={valid}
          world={world}
          suggestions={suggestions}
          onFocus={onFocus}
          onEdit={edit}
        />
      )}
    </div>
  );
}

function PortalWorld({
  draft,
  valid,
  world,
  suggestions,
  onFocus,
  onEdit,
}: {
  draft: string;
  valid: boolean;
  world: string;
  suggestions: string[];
  onFocus: () => void;
  onEdit: (next: string) => void;
}) {
  return (
    <>
      <label className={styles.field}>
        <span>
          <FormattedMessage id="editor.portalWorld" />
        </span>
        <input
          className={ui.input}
          list="portal-worlds"
          value={draft}
          spellCheck={false}
          autoCapitalize="off"
          onFocus={onFocus}
          onChange={(e) => onEdit(e.target.value.trim().toLowerCase())}
        />
        <datalist id="portal-worlds">
          {suggestions
            .filter((name) => isPortalTarget(world, name))
            .map((name) => (
              <option key={name} value={name} />
            ))}
        </datalist>
      </label>
      <p className={valid ? panel.hint : styles.invalid}>
        <FormattedMessage
          id={valid ? "editor.portalHint" : "editor.portalInvalid"}
          values={{ world: overworldOf(world) }}
        />
      </p>
    </>
  );
}
