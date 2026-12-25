import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faGlobe,
  faLock,
  faTrashCan,
} from "@fortawesome/sharp-solid-svg-icons";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import type { Member } from "../../shared/protocol.ts";
import {
  type Access,
  canAssign,
  MAIN_WORLD,
  overworldOf,
  type PublicRole,
  type Role,
  ROLES,
} from "../../shared/worlds.ts";
import type { GameClient, UiState } from "../game/GameClient.ts";
import panel from "./SidePanel.module.css";
import ui from "./ui.module.css";
import styles from "./WorldMenu.module.css";

/**
 * Who may come into the world and its areas and what they may do, for the
 * owner and admins. Every change counts right away.
 */
export function WorldSharing({
  client,
  state,
}: {
  client: GameClient;
  state: UiState;
}) {
  const id = useId();
  const world = state.world!;
  const over = overworldOf(world.name);
  const owns = world.access === "owner";
  const alwaysPublic = over === MAIN_WORLD;
  const { isPublic, publicRole } = world;
  const setPublicRole = (role: PublicRole) => client.setWorldAccess(true, role);

  return (
    <>
      <p className={styles.hint}>
        <FormattedMessage id="worldMenu.sharingHint" values={{ world: over }} />{" "}
        {!owns && <FormattedMessage id="worldMenu.ownerDecides" />}
      </p>

      <fieldset className={styles.choices} disabled={!owns}>
        <legend className={panel.heading}>
          <FormattedMessage id="worldMenu.whoEnters" />
        </legend>
        <Choice
          name={`${id}-who`}
          icon={<FontAwesomeIcon icon={faGlobe} className={styles.public} />}
          checked={isPublic}
          onChoose={() => client.setWorldAccess(true, publicRole)}
          title={<FormattedMessage id="worldMenu.everyone" />}
        >
          <FormattedMessage id="worldMenu.everyoneHint" />
        </Choice>
        <Choice
          name={`${id}-who`}
          icon={<FontAwesomeIcon icon={faLock} />}
          checked={!isPublic}
          disabled={alwaysPublic}
          onChoose={() => client.setWorldAccess(false, publicRole)}
          title={<FormattedMessage id="worldMenu.listOnly" />}
        >
          <FormattedMessage
            id={
              alwaysPublic
                ? "worldMenu.alwaysPublicHint"
                : "worldMenu.listOnlyHint"
            }
          />
        </Choice>
      </fieldset>

      {isPublic && (
        <fieldset className={styles.choices} disabled={!owns}>
          <legend className={panel.heading}>
            <FormattedMessage id="worldMenu.everyoneCan" />
          </legend>
          <Choice
            name={`${id}-can`}
            checked={publicRole === "player"}
            onChoose={() => setPublicRole("player")}
            title={<FormattedMessage id="worldMenu.explore" />}
          >
            <FormattedMessage id="worldMenu.exploreHint" />
          </Choice>
          <Choice
            name={`${id}-can`}
            checked={publicRole === "builder"}
            onChoose={() => setPublicRole("builder")}
            title={<FormattedMessage id="worldMenu.build" />}
          >
            <FormattedMessage id="worldMenu.buildHint" />
          </Choice>
        </fieldset>
      )}

      <People client={client} state={state} />
    </>
  );
}

function Choice({
  name,
  icon,
  checked,
  disabled,
  onChoose,
  title,
  children,
}: {
  name: string;
  icon?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChoose: () => void;
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className={styles.choice}>
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onChoose}
      />
      {icon}
      <span>
        <strong>{title}</strong>
        <small>{children}</small>
      </span>
    </label>
  );
}

function People({ client, state }: { client: GameClient; state: UiState }) {
  const { formatMessage: t } = useIntl();
  const id = useId();
  const world = state.world!;
  const { access, isPublic, owner } = world;
  const members = state.worldMenu?.members ?? null;
  const [name, setName] = useState("");
  // Until one is chosen, what a new entry is most likely for.
  const [chosen, setRole] = useState<Role | null>(null);
  const role = chosen ?? (isPublic ? "builder" : "player");
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    client.setMember(name.trim(), role);
    setName("");
  };

  return (
    <section className={panel.section}>
      <h3 className={panel.heading}>
        <FormattedMessage id="worldMenu.people" />{" "}
        {members && (
          <span className={panel.count}>
            {members.length + (owner ? 1 : 0)}
          </span>
        )}
      </h3>
      <p className={styles.hint}>
        <FormattedMessage
          id={
            !isPublic
              ? "worldMenu.peoplePrivate"
              : world.publicRole === "builder"
                ? "worldMenu.peopleBuild"
                : "worldMenu.peopleExplore"
          }
        />
      </p>
      {members === null ? (
        <p className={panel.empty}>
          <FormattedMessage id="worldMenu.loading" />
        </p>
      ) : (
        <ul className={styles.list}>
          {owner && (
            <li>
              <span className={styles.rowText}>
                <strong>
                  {owner}{" "}
                  {owner === state.savedName && (
                    <FormattedMessage id="worldMenu.you" />
                  )}
                </strong>
                <small>
                  <FormattedMessage id="worldMenu.roleHint.owner" />
                </small>
              </span>
              <span className={styles.here}>
                <FormattedMessage id="worldMenu.role.owner" />
              </span>
            </li>
          )}
          {members.map((member) => (
            <MemberEntry
              key={member.name}
              client={client}
              member={member}
              access={access}
              own={member.name === state.savedName}
            />
          ))}
        </ul>
      )}
      <form className={styles.add} onSubmit={add}>
        <label htmlFor={id}>
          <FormattedMessage id="worldMenu.addPlayer" />
        </label>
        <div className={styles.toolbar}>
          <input
            id={id}
            className={ui.input}
            value={name}
            placeholder={t({ id: "worldMenu.playerName" })}
            autoComplete="off"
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
            <RoleOptions
              roles={ROLES.filter((option) => canAssign(access, option))}
            />
          </select>
          <button
            className={`${ui.button} ${ui.primary}`}
            disabled={!name.trim()}
          >
            <FormattedMessage id="worldMenu.add" />
          </button>
        </div>
      </form>
    </section>
  );
}

function RoleOptions({ roles }: { roles: Role[] }) {
  const { formatMessage: t } = useIntl();
  return roles.map((role) => (
    <option key={role} value={role}>
      {t({ id: `worldMenu.role.${role}` })}
    </option>
  ));
}

function MemberEntry({
  client,
  member,
  access,
  own,
}: {
  client: GameClient;
  member: Member;
  access: Access;
  own: boolean;
}) {
  const { formatMessage: t } = useIntl();
  const { name, role } = member;
  const changeable = canAssign(access, role);
  const remove = t({ id: "worldMenu.remove" }, { name });
  return (
    <li>
      <span className={styles.rowText}>
        <strong>
          {name} {own && <FormattedMessage id="worldMenu.you" />}
        </strong>
        <small className={role === "blocked" ? styles.error : undefined}>
          <FormattedMessage id={`worldMenu.roleHint.${role}`} />
        </small>
      </span>
      {changeable ? (
        <>
          <select
            className={ui.input}
            value={role}
            aria-label={t({ id: "worldMenu.rightOf" }, { name })}
            onChange={(e) => client.setMember(name, e.target.value as Role)}
          >
            <RoleOptions
              roles={ROLES.filter((option) => canAssign(access, option))}
            />
          </select>
          <button
            className={`${ui.button} ${ui.danger} ${styles.square}`}
            onClick={() => client.setMember(name, null)}
            aria-label={remove}
            title={remove}
          >
            <FontAwesomeIcon icon={faTrashCan} />
          </button>
        </>
      ) : (
        <span className={styles.instead}>
          <FormattedMessage id={`worldMenu.role.${role}`} />
        </span>
      )}
    </li>
  );
}
