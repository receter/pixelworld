import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faChevronLeft,
  faChevronRight,
  faCrown,
  faDoorOpen,
  faEye,
  faGlobe,
  faHammer,
  faLock,
  faPlus,
  faRightLeft,
  faUserShield,
} from "@fortawesome/sharp-solid-svg-icons";
import { type FormEvent, useId, useMemo, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import type { WorldInfo, WorldSummary } from "../../shared/protocol.ts";
import {
  type Access,
  canBuild,
  canManage,
  isSubworld,
  isWorldPart,
  overworldOf,
} from "../../shared/worlds.ts";
import { defaultAvatar } from "../game/avatar.ts";
import type { GameClient, UiState } from "../game/GameClient.ts";
import { Avatar } from "./Avatar.tsx";
import panel from "./SidePanel.module.css";
import { SidePanel } from "./SidePanel.tsx";
import ui from "./ui.module.css";
import { WorldIcon } from "./WorldIcon.tsx";
import styles from "./WorldMenu.module.css";
import { WorldRow } from "./WorldRow.tsx";
import { WorldSharing } from "./WorldSharing.tsx";
import { WorldSwitcher } from "./WorldSwitcher.tsx";

/** The menu opens on the world; the other two lead back to it. */
type Page = "world" | "sharing" | "worlds";

interface Props {
  client: GameClient;
  ui: UiState;
}

/** What players call a world: an area only by the part after the dot. */
const shortName = (name: string) => name.split(".")[1] ?? name;

/**
 * The world the player is in: what they may do there, who is there and its
 * areas (subworlds). From it, one page leads to the other worlds, and one to
 * who may enter and build, for the owner and admins.
 */
export function WorldMenu({ client, ui: state }: Props) {
  const { formatMessage: t } = useIntl();
  const world = state.world!;
  const manage = canManage(world.access);
  const [chosen, setPage] = useState<Page>("world");
  // The right to manage can be taken away while the page is open.
  const page = chosen === "sharing" && !manage ? "world" : chosen;
  const over = overworldOf(world.name);
  const back = t({ id: "worldMenu.back" }, { world: shortName(world.name) });

  return (
    <SidePanel
      client={client}
      side="left"
      label={t({ id: "worldMenu.label" }, { world: world.name })}
      header={
        page === "world" ? (
          <>
            <WorldIcon
              client={client}
              tilesVersion={state.tilesVersion}
              size={40}
            />
            <div className={styles.titles}>
              {isSubworld(world.name) && (
                <small className={styles.path}>{over} ›</small>
              )}
              <h2>{shortName(world.name)}</h2>
              {!isSubworld(world.name) && world.owner && (
                <small>
                  {world.owner === state.savedName ? (
                    <FormattedMessage id="worldMenu.yours" />
                  ) : (
                    <FormattedMessage
                      id="worldMenu.by"
                      values={{ name: world.owner }}
                    />
                  )}
                </small>
              )}
            </div>
            <button className={ui.button} onClick={() => setPage("worlds")}>
              <FontAwesomeIcon icon={faRightLeft} />
              <FormattedMessage id="worldMenu.switch" />
            </button>
          </>
        ) : (
          <>
            <button
              className={`${ui.button} ${styles.square}`}
              onClick={() => setPage("world")}
              aria-label={back}
              title={back}
            >
              <FontAwesomeIcon icon={faChevronLeft} />
            </button>
            <div className={styles.titles}>
              <small>
                {page === "sharing" ? (
                  over
                ) : (
                  <FormattedMessage
                    id="worldMenu.youreIn"
                    values={{ world: shortName(world.name) }}
                  />
                )}
              </small>
              <h2>
                <FormattedMessage
                  id={
                    page === "sharing"
                      ? "worldMenu.sharing"
                      : "worldMenu.switch"
                  }
                />
              </h2>
            </div>
          </>
        )
      }
      onClose={() => client.closeMenu()}
    >
      {/* The key starts every page at its top. */}
      <div key={page} className={styles.page}>
        {page === "world" && (
          <WorldPage
            client={client}
            state={state}
            onSharing={() => setPage("sharing")}
          />
        )}
        {page === "worlds" && <WorldSwitcher client={client} state={state} />}
        {page === "sharing" && <WorldSharing client={client} state={state} />}
      </div>
    </SidePanel>
  );
}

function WorldPage({
  client,
  state,
  onSharing,
}: {
  client: GameClient;
  state: UiState;
  onSharing: () => void;
}) {
  const world = state.world!;
  const name = state.savedName ?? "";
  const ownAvatar = useMemo(
    () => state.avatar ?? defaultAvatar(name),
    [state.avatar, name],
  );

  return (
    <>
      <section className={styles.status}>
        <Rights world={world} />
        <Visibility world={world} onSharing={onSharing} />
      </section>

      <section className={panel.section}>
        <h3 className={panel.heading}>
          <FormattedMessage id="worldMenu.online" />{" "}
          <span className={panel.count}>{state.players.length + 1}</span>
        </h3>
        <ul className={styles.players}>
          <li>
            <Avatar pixels={ownAvatar} scale={1} />
            <span>
              {name}{" "}
              <small>
                <FormattedMessage id="worldMenu.you" />
              </small>
            </span>
          </li>
          {state.players.map((player) => (
            <OnlineEntry key={player.id} {...player} />
          ))}
        </ul>
      </section>

      <Areas client={client} state={state} />

      <dl className={styles.details}>
        {world.owner && (
          <>
            <dt>
              <FormattedMessage id="worldMenu.owner" />
            </dt>
            <dd>
              {world.owner}{" "}
              {world.owner === name && <FormattedMessage id="worldMenu.you" />}
            </dd>
          </>
        )}
        <dt>
          <FormattedMessage id="worldMenu.tileSize" />
        </dt>
        <dd>
          <FormattedMessage
            id="worldMenu.tilePixels"
            values={{ size: world.tileSize }}
          />
        </dd>
      </dl>
    </>
  );
}

const RIGHTS_ICONS = {
  owner: faCrown,
  admin: faUserShield,
  builder: faHammer,
  player: faEye,
} satisfies Record<Access, unknown>;

/** What the player may do here, in a sentence. */
function Rights({ world }: { world: WorldInfo }) {
  const { access, owner } = world;
  return (
    <div className={styles.statusRow}>
      <span className={`${styles.rights} ${styles[access]}`} aria-hidden>
        <FontAwesomeIcon icon={RIGHTS_ICONS[access]} />
      </span>
      <div className={styles.statusText}>
        <strong>
          <FormattedMessage id={`worldMenu.can.${access}`} />
        </strong>
        <small>
          {access === "player" && owner ? (
            <FormattedMessage
              id="worldMenu.canHint.playerAsk"
              values={{ owner }}
            />
          ) : (
            <FormattedMessage id={`worldMenu.canHint.${access}`} />
          )}
        </small>
      </div>
    </div>
  );
}

/** Who may come in, and for the owner and admins the way to change it. */
function Visibility({
  world,
  onSharing,
}: {
  world: WorldInfo;
  onSharing: () => void;
}) {
  return (
    <div className={styles.statusRow}>
      <span
        className={`${styles.visibility} ${world.isPublic ? styles.public : ""}`}
        aria-hidden
      >
        <FontAwesomeIcon icon={world.isPublic ? faGlobe : faLock} />
      </span>
      <div className={styles.statusText}>
        <strong>
          <FormattedMessage
            id={world.isPublic ? "worldMenu.public" : "worldMenu.private"}
          />
        </strong>
        <small>
          <FormattedMessage
            id={
              !world.isPublic
                ? "worldMenu.privateHint"
                : world.publicRole === "player"
                  ? "worldMenu.publicPlay"
                  : canBuild(world.access)
                    ? "worldMenu.publicBuild"
                    : // This player may do less than everyone.
                      "worldMenu.publicEnter"
            }
          />
        </small>
      </div>
      {canManage(world.access) && (
        <button className={ui.button} onClick={onSharing}>
          <FormattedMessage id="worldMenu.sharing" />
          <FontAwesomeIcon icon={faChevronRight} />
        </button>
      )}
    </div>
  );
}

function OnlineEntry({
  name,
  avatar,
}: {
  name: string;
  avatar: UiState["avatar"];
}) {
  const fallback = useMemo(() => defaultAvatar(name), [name]);
  return (
    <li>
      <Avatar pixels={avatar ?? fallback} scale={1} />
      <span>{name}</span>
    </li>
  );
}

/**
 * The main map and its areas. Who may not build reaches areas only through
 * their portals, so theirs have no button. Left out where there are none
 * and the player can't add any.
 */
function Areas({ client, state }: { client: GameClient; state: UiState }) {
  const world = state.world!;
  const over = overworldOf(world.name);
  const menu = state.worldMenu;
  const manage = canManage(world.access);
  const portalsOnly = !canBuild(world.access);
  const main = menu?.worlds.find((w) => w.name === over);
  const areas = menu?.subworlds ?? [];
  if (menu && areas.length === 0 && !manage) return null;

  /** An overworld's count has everyone in its areas too. */
  const onMain = (w: WorldSummary) =>
    w.online - areas.reduce((sum, area) => sum + area.online, 0);

  return (
    <section className={panel.section}>
      <h3 className={panel.heading}>
        <FormattedMessage id="worldMenu.areas" values={{ world: over }} />
      </h3>
      <p className={styles.hint}>
        <FormattedMessage
          id={portalsOnly ? "worldMenu.areasPortals" : "worldMenu.areasHint"}
          values={{ world: over }}
        />
      </p>
      {!menu ? (
        <p className={panel.empty}>
          <FormattedMessage id="worldMenu.loading" />
        </p>
      ) : (
        <ul className={styles.list}>
          {main && (
            <WorldRow
              client={client}
              world={main}
              title={over}
              here={world.name === over}
            >
              <FormattedMessage id="worldMenu.mainMap" />
              {" · "}
              <FormattedMessage
                id="worldMenu.hereCount"
                values={{ count: onMain(main) }}
              />
            </WorldRow>
          )}
          {areas.map((area) => (
            <WorldRow
              key={area.name}
              client={client}
              world={area}
              title={shortName(area.name)}
              here={world.name === area.name}
              instead={
                portalsOnly && (
                  <>
                    <FontAwesomeIcon icon={faDoorOpen} />
                    <FormattedMessage id="worldMenu.viaPortal" />
                  </>
                )
              }
            >
              <FormattedMessage
                id="worldMenu.hereCount"
                values={{ count: area.online }}
              />
            </WorldRow>
          ))}
        </ul>
      )}
      {manage && <NewArea client={client} over={over} areas={areas} />}
    </section>
  );
}

function NewArea({
  client,
  over,
  areas,
}: {
  client: GameClient;
  over: string;
  areas: WorldSummary[];
}) {
  const { formatMessage: t } = useIntl();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const taken = areas.some((area) => area.name === `${over}.${name}`);
  const valid = isWorldPart(name) && !taken;
  const create = (event: FormEvent) => {
    event.preventDefault();
    if (valid) client.createSubworld(name);
  };

  if (!open) {
    return (
      <button
        className={`${ui.button} ${styles.addArea}`}
        onClick={() => setOpen(true)}
      >
        <FontAwesomeIcon icon={faPlus} />
        <FormattedMessage id="worldMenu.newArea" />
      </button>
    );
  }
  return (
    <form className={styles.form} onSubmit={create}>
      <label htmlFor={id}>
        <FormattedMessage id="worldMenu.areaName" />
      </label>
      <div className={`${ui.input} ${styles.prefixed}`}>
        <span aria-hidden>{over}.</span>
        <input
          id={id}
          value={name}
          placeholder={t({ id: "worldMenu.areaPlaceholder" })}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="off"
          onChange={(e) => setName(e.target.value.toLowerCase())}
        />
      </div>
      {taken ? (
        <p className={styles.error} role="alert">
          <FormattedMessage id="notice.worldTaken" />
        </p>
      ) : (
        <p className={styles.hint}>
          <FormattedMessage
            id="worldMenu.areaNameHint"
            values={{ world: over }}
          />
        </p>
      )}
      <div className={styles.formButtons}>
        <button
          type="button"
          className={ui.button}
          onClick={() => setOpen(false)}
        >
          <FormattedMessage id="worldMenu.cancel" />
        </button>
        <button className={`${ui.button} ${ui.primary}`} disabled={!valid}>
          <FormattedMessage id="worldMenu.create" />
        </button>
      </div>
    </form>
  );
}
