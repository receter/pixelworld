import { type FormEvent, useMemo, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import type { Member, WorldSummary } from "../../shared/protocol.ts";
import {
  canAssign,
  canBuild,
  canManage,
  isSubworld,
  isWorldPart,
  MAIN_WORLD,
  overworldOf,
  type Role,
  ROLES,
  TILE_SIZES,
} from "../../shared/worlds.ts";
import { defaultAvatar } from "../game/avatar.ts";
import type { GameClient, UiState } from "../game/GameClient.ts";
import { Avatar } from "./Avatar.tsx";
import panel from "./SidePanel.module.css";
import { SidePanel } from "./SidePanel.tsx";
import ui from "./ui.module.css";
import { WorldIcon } from "./WorldIcon.tsx";
import styles from "./WorldMenu.module.css";

type Tab = "overview" | "worlds" | "access";

interface Props {
  client: GameClient;
  ui: UiState;
}

/**
 * The world the player is in, who is there, other worlds to go to, and for
 * the owner and admins who may enter and build.
 */
export function WorldMenu({ client, ui: state }: Props) {
  const { formatMessage: t } = useIntl();
  const world = state.world!;
  const manage = canManage(world.access);
  const [chosen, setChosen] = useState<Tab>("overview");
  const tab = chosen === "access" && !manage ? "overview" : chosen;
  const tabs: Tab[] = manage
    ? ["overview", "worlds", "access"]
    : ["overview", "worlds"];

  return (
    <SidePanel
      client={client}
      side="left"
      label={t({ id: "worldMenu.label" }, { world: world.name })}
      title={world.name}
      badges={[
        isSubworld(world.name) && <FormattedMessage id="worldMenu.subworld" />,
      ]}
      onClose={() => client.closeMenu()}
    >
      <div className={styles.menu}>
        <div className={styles.tabs} role="tablist">
          {tabs.map((id) => (
            <button
              key={id}
              role="tab"
              className={`${ui.button} ${ui.tool} ${styles.tab}`}
              aria-selected={tab === id}
              aria-pressed={tab === id}
              onClick={() => setChosen(id)}
            >
              <FormattedMessage id={`worldMenu.tab.${id}`} />
            </button>
          ))}
        </div>
        {tab === "overview" && <Overview client={client} state={state} />}
        {tab === "worlds" && <Worlds client={client} state={state} />}
        {tab === "access" && <Access client={client} state={state} />}
      </div>
      <footer className={panel.footer}>
        <span className={ui.spacer} />
        <button className={ui.button} onClick={() => client.closeMenu()}>
          <FormattedMessage id="editor.close" />
        </button>
      </footer>
    </SidePanel>
  );
}

function Overview({ client, state }: { client: GameClient; state: UiState }) {
  const world = state.world!;
  const over = overworldOf(world.name);
  const name = state.savedName ?? "";
  const ownAvatar = useMemo(
    () => state.avatar ?? defaultAvatar(name),
    [state.avatar, name],
  );
  const menu = state.worldMenu;
  const family: WorldSummary[] = menu
    ? [...menu.worlds.filter((w) => w.name === over), ...menu.subworlds]
    : [];

  return (
    <>
      <section className={styles.head}>
        <WorldIcon client={client} tilesVersion={state.tilesVersion} />
        <div className={styles.headText}>
          <strong>{world.name}</strong>
          <small>
            {isSubworld(world.name) ? (
              <FormattedMessage
                id="worldMenu.subworldOf"
                values={{ world: over }}
              />
            ) : (
              <FormattedMessage id="worldMenu.overworld" />
            )}
          </small>
        </div>
      </section>

      <dl className={styles.details}>
        <dt>
          <FormattedMessage id="worldMenu.owner" />
        </dt>
        <dd>{world.owner ?? "–"}</dd>
        <dt>
          <FormattedMessage id="worldMenu.visibility" />
        </dt>
        <dd>
          <FormattedMessage
            id={
              !world.isPublic
                ? "worldMenu.private"
                : world.publicRole === "builder"
                  ? "worldMenu.publicBuild"
                  : "worldMenu.publicPlay"
            }
          />
        </dd>
        <dt>
          <FormattedMessage id="worldMenu.yourRights" />
        </dt>
        <dd>
          <FormattedMessage id={`worldMenu.role.${world.access}`} />
        </dd>
        <dt>
          <FormattedMessage id="worldMenu.tileSize" />
        </dt>
        <dd>{world.tileSize} px</dd>
      </dl>

      <section className={panel.section}>
        <h3 className={panel.heading}>
          <FormattedMessage id="worldMenu.online" />{" "}
          <span className={panel.count}>{state.players.length + 1}</span>
        </h3>
        <ul className={styles.players}>
          <li>
            <Avatar pixels={ownAvatar} scale={1} />
            <span>
              {name} <FormattedMessage id="worldMenu.you" />
            </span>
          </li>
          {state.players.map((player) => (
            <OnlineEntry key={player.id} {...player} />
          ))}
        </ul>
      </section>

      <section className={panel.section}>
        <h3 className={panel.heading}>
          <FormattedMessage id="worldMenu.subworlds" values={{ world: over }} />
        </h3>
        {!menu ? (
          <p className={panel.empty}>
            <FormattedMessage id="worldMenu.loading" />
          </p>
        ) : (
          <WorldList
            client={client}
            worlds={family}
            here={world.name}
            portalsOnly={!canBuild(world.access)}
          />
        )}
        {canManage(world.access) && (
          <CreateSubworld client={client} over={over} />
        )}
      </section>
    </>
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
 * Worlds to go to, the one the player is in marked. With `portalsOnly`,
 * subworlds are only reached through their portals.
 */
function WorldList({
  client,
  worlds,
  here,
  portalsOnly = false,
}: {
  client: GameClient;
  worlds: WorldSummary[];
  here: string;
  portalsOnly?: boolean;
}) {
  if (worlds.length === 0) {
    return (
      <p className={panel.empty}>
        <FormattedMessage id="worldMenu.none" />
      </p>
    );
  }
  return (
    <ul className={styles.worlds}>
      {worlds.map((world) => (
        <li key={world.name}>
          <span className={styles.worldName}>
            <strong>{world.name}</strong>
            <small>
              <FormattedMessage
                id={world.isPublic ? "worldMenu.public" : "worldMenu.private"}
              />
              {world.owner && (
                <>
                  {" · "}
                  <FormattedMessage
                    id="worldMenu.by"
                    values={{ name: world.owner }}
                  />
                </>
              )}
              {" · "}
              <FormattedMessage
                id="worldMenu.onlineCount"
                values={{ count: world.online }}
              />
            </small>
          </span>
          {world.name === here ? (
            <span className={styles.here}>
              <FormattedMessage id="worldMenu.here" />
            </span>
          ) : portalsOnly && isSubworld(world.name) ? (
            <span className={styles.portalsOnly}>
              <FormattedMessage id="worldMenu.portalsOnly" />
            </span>
          ) : (
            <button
              className={`${ui.button} ${ui.tool}`}
              onClick={() => client.enterWorld(world.name)}
            >
              <FormattedMessage id="worldMenu.enter" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function CreateSubworld({
  client,
  over,
}: {
  client: GameClient;
  over: string;
}) {
  const { formatMessage: t } = useIntl();
  const [name, setName] = useState("");
  const valid = isWorldPart(name);
  const create = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    client.createSubworld(name);
    setName("");
  };
  return (
    <form className={styles.create} onSubmit={create}>
      <label className={styles.prefixed}>
        <span>{over}.</span>
        <input
          className={ui.input}
          value={name}
          placeholder={t({ id: "worldMenu.subworldPlaceholder" })}
          aria-label={t({ id: "worldMenu.subworldName" })}
          spellCheck={false}
          autoCapitalize="off"
          onChange={(e) => setName(e.target.value.toLowerCase())}
        />
      </label>
      <button className={ui.button} disabled={!valid}>
        <FormattedMessage id="worldMenu.create" />
      </button>
    </form>
  );
}

function Worlds({ client, state }: { client: GameClient; state: UiState }) {
  const { formatMessage: t } = useIntl();
  const [name, setName] = useState("");
  const [tileSize, setTileSize] = useState<number>(32);
  const menu = state.worldMenu;
  const taken = menu?.worlds.some((w) => w.name === name);
  const valid = isWorldPart(name) && !taken;
  const create = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    client.createWorld(name, tileSize);
    setName("");
  };

  return (
    <>
      <section className={panel.section}>
        <h3 className={panel.heading}>
          <FormattedMessage id="worldMenu.worlds" />
        </h3>
        {!menu ? (
          <p className={panel.empty}>
            <FormattedMessage id="worldMenu.loading" />
          </p>
        ) : (
          <WorldList
            client={client}
            worlds={menu.worlds}
            here={overworldOf(state.world!.name)}
          />
        )}
      </section>
      <section className={panel.section}>
        <h3 className={panel.heading}>
          <FormattedMessage id="worldMenu.newWorld" />
        </h3>
        <form className={styles.create} onSubmit={create}>
          <input
            className={ui.input}
            value={name}
            placeholder={t({ id: "worldMenu.worldPlaceholder" })}
            aria-label={t({ id: "worldMenu.worldName" })}
            spellCheck={false}
            autoCapitalize="off"
            onChange={(e) => setName(e.target.value.toLowerCase())}
          />
          <select
            className={ui.input}
            value={tileSize}
            aria-label={t({ id: "worldMenu.tileSize" })}
            onChange={(e) => setTileSize(Number(e.target.value))}
          >
            {TILE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size} px
              </option>
            ))}
          </select>
          <button className={ui.button} disabled={!valid}>
            <FormattedMessage id="worldMenu.create" />
          </button>
        </form>
        <p className={panel.hint}>
          <FormattedMessage
            id={taken ? "notice.worldTaken" : "worldMenu.newWorldHint"}
          />
        </p>
      </section>
    </>
  );
}

function Access({ client, state }: { client: GameClient; state: UiState }) {
  const { formatMessage: t } = useIntl();
  const world = state.world!;
  const { access } = world;
  const alwaysPublic = overworldOf(world.name) === MAIN_WORLD;
  const members = state.worldMenu?.members ?? null;
  const assignable = ROLES.filter((role) => canAssign(access, role));
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>(world.isPublic ? "blocked" : "player");
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    client.setMember(name.trim(), role);
    setName("");
  };

  return (
    <>
      <section className={panel.section}>
        {access === "owner" ? (
          <>
            <label className={panel.toggle}>
              <input
                type="checkbox"
                checked={world.isPublic}
                disabled={alwaysPublic}
                onChange={(e) =>
                  client.setWorldAccess(e.target.checked, world.publicRole)
                }
              />
              <span>
                <strong>
                  <FormattedMessage id="worldMenu.isPublic" />
                </strong>
                <small>
                  <FormattedMessage
                    id={
                      alwaysPublic
                        ? "worldMenu.alwaysPublicHint"
                        : world.isPublic
                          ? "worldMenu.publicHint"
                          : "worldMenu.privateHint"
                    }
                  />
                </small>
              </span>
            </label>
            {world.isPublic && (
              <label className={styles.everyone}>
                <span>
                  <FormattedMessage id="worldMenu.everyoneCan" />
                </span>
                <select
                  className={ui.input}
                  value={world.publicRole}
                  onChange={(e) =>
                    client.setWorldAccess(
                      true,
                      e.target.value === "builder" ? "builder" : "player",
                    )
                  }
                >
                  <option value="player">
                    {t({ id: "worldMenu.everyonePlay" })}
                  </option>
                  <option value="builder">
                    {t({ id: "worldMenu.everyoneBuild" })}
                  </option>
                </select>
              </label>
            )}
          </>
        ) : (
          <p className={panel.hint}>
            <FormattedMessage id="worldMenu.ownerDecides" />
          </p>
        )}
      </section>

      <section className={panel.section}>
        <h3 className={panel.heading}>
          <FormattedMessage id="worldMenu.members" />{" "}
          {members && <span className={panel.count}>{members.length}</span>}
        </h3>
        <p className={panel.hint}>
          <FormattedMessage
            id={
              world.isPublic
                ? "worldMenu.membersPublic"
                : "worldMenu.membersPrivate"
            }
          />
        </p>
        {members === null ? (
          <p className={panel.empty}>
            <FormattedMessage id="worldMenu.loading" />
          </p>
        ) : (
          <ul className={styles.members}>
            {members.map((member) => (
              <MemberEntry
                key={member.name}
                client={client}
                member={member}
                state={state}
              />
            ))}
          </ul>
        )}
        <form className={styles.create} onSubmit={add}>
          <input
            className={ui.input}
            value={name}
            placeholder={t({ id: "worldMenu.playerName" })}
            aria-label={t({ id: "worldMenu.playerName" })}
            spellCheck={false}
            autoCapitalize="off"
            onChange={(e) => setName(e.target.value)}
          />
          <select
            className={ui.input}
            value={role}
            aria-label={t({ id: "worldMenu.right" })}
            onChange={(e) => setRole(e.target.value as Role)}
          >
            {assignable.map((option) => (
              <option key={option} value={option}>
                {t({ id: `worldMenu.role.${option}` })}
              </option>
            ))}
          </select>
          <button className={ui.button} disabled={!name.trim()}>
            <FormattedMessage id="worldMenu.add" />
          </button>
        </form>
      </section>
    </>
  );
}

function MemberEntry({
  client,
  member,
  state,
}: {
  client: GameClient;
  member: Member;
  state: UiState;
}) {
  const { formatMessage: t } = useIntl();
  const { access } = state.world!;
  const changeable = canAssign(access, member.role);
  const options = ROLES.filter(
    (role) => role === member.role || canAssign(access, role),
  );
  return (
    <li>
      <span className={styles.memberName}>{member.name}</span>
      <select
        className={ui.input}
        value={member.role}
        disabled={!changeable}
        aria-label={t({ id: "worldMenu.rightOf" }, { name: member.name })}
        onChange={(e) => client.setMember(member.name, e.target.value as Role)}
      >
        {options.map((role) => (
          <option key={role} value={role}>
            {t({ id: `worldMenu.role.${role}` })}
          </option>
        ))}
      </select>
      <button
        className={`${ui.button} ${ui.tool} ${ui.danger}`}
        disabled={!changeable}
        onClick={() => client.setMember(member.name, null)}
        aria-label={t({ id: "worldMenu.remove" }, { name: member.name })}
        title={t({ id: "worldMenu.remove" }, { name: member.name })}
      >
        ×
      </button>
    </li>
  );
}
