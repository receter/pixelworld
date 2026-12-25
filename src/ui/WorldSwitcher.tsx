import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faLock,
  faMagnifyingGlass,
  faPlus,
} from "@fortawesome/sharp-solid-svg-icons";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import type { WorldSummary } from "../../shared/protocol.ts";
import {
  isWorldPart,
  MAIN_WORLD,
  overworldOf,
  TILE_SIZES,
} from "../../shared/worlds.ts";
import type { GameClient, UiState } from "../game/GameClient.ts";
import panel from "./SidePanel.module.css";
import ui from "./ui.module.css";
import styles from "./WorldMenu.module.css";
import { WorldRow } from "./WorldRow.tsx";

/** The worlds the player can go to, their own first, and making a new one. */
export function WorldSwitcher({
  client,
  state,
}: {
  client: GameClient;
  state: UiState;
}) {
  const { formatMessage: t } = useIntl();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const menu = state.worldMenu;
  const wanted = query.trim().toLowerCase();
  const found = (menu?.worlds ?? []).filter(
    ({ name, owner }) =>
      name.includes(wanted) || owner?.toLowerCase().includes(wanted),
  );
  const isMine = (world: WorldSummary) => world.owner === state.savedName;
  const here = overworldOf(state.world!.name);

  return (
    <>
      <div className={styles.toolbar}>
        <label className={`${ui.input} ${styles.search}`}>
          <FontAwesomeIcon icon={faMagnifyingGlass} />
          <input
            type="search"
            value={query}
            placeholder={t({ id: "worldMenu.find" })}
            aria-label={t({ id: "worldMenu.find" })}
            spellCheck={false}
            autoCapitalize="off"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {!creating && (
          <button
            className={`${ui.button} ${ui.primary}`}
            onClick={() => setCreating(true)}
          >
            <FontAwesomeIcon icon={faPlus} />
            <FormattedMessage id="worldMenu.newWorld" />
          </button>
        )}
      </div>

      {creating && (
        <NewWorld
          client={client}
          worlds={menu?.worlds ?? []}
          onCancel={() => setCreating(false)}
        />
      )}

      {!menu ? (
        <p className={panel.empty}>
          <FormattedMessage id="worldMenu.loading" />
        </p>
      ) : found.length === 0 ? (
        <p className={panel.empty}>
          <FormattedMessage id="worldMenu.noneFound" />
        </p>
      ) : (
        <>
          <Group
            client={client}
            title={<FormattedMessage id="worldMenu.yourWorlds" />}
            worlds={found.filter(isMine)}
            here={here}
            mine
          />
          <Group
            client={client}
            title={<FormattedMessage id="worldMenu.otherWorlds" />}
            worlds={found.filter((world) => !isMine(world))}
            here={here}
          />
        </>
      )}
    </>
  );
}

function Group({
  client,
  title,
  worlds,
  here,
  mine = false,
}: {
  client: GameClient;
  title: ReactNode;
  worlds: WorldSummary[];
  here: string;
  mine?: boolean;
}) {
  if (worlds.length === 0) return null;
  return (
    <section className={panel.section}>
      <h3 className={panel.heading}>
        {title} <span className={panel.count}>{worlds.length}</span>
      </h3>
      <ul className={styles.list}>
        {worlds.map((world) => (
          <WorldRow
            key={world.name}
            client={client}
            world={world}
            title={world.name}
            here={world.name === here}
          >
            <Describe world={world} mine={mine} />
            {" · "}
            <FormattedMessage
              id="worldMenu.onlineCount"
              values={{ count: world.online }}
            />
          </WorldRow>
        ))}
      </ul>
    </section>
  );
}

/** Whose world it is, and why the player can go there. */
function Describe({ world, mine }: { world: WorldSummary; mine: boolean }) {
  if (world.name === MAIN_WORLD) {
    return <FormattedMessage id="worldMenu.mainWorld" />;
  }
  return (
    <>
      {!mine && world.owner && (
        <>
          <FormattedMessage id="worldMenu.by" values={{ name: world.owner }} />
          {" · "}
        </>
      )}
      {!world.isPublic && <FontAwesomeIcon icon={faLock} />}{" "}
      <FormattedMessage
        id={
          world.isPublic
            ? "worldMenu.public"
            : mine
              ? "worldMenu.private"
              : "worldMenu.invited"
        }
      />
    </>
  );
}

function NewWorld({
  client,
  worlds,
  onCancel,
}: {
  client: GameClient;
  worlds: WorldSummary[];
  onCancel: () => void;
}) {
  const { formatMessage: t } = useIntl();
  const id = useId();
  const [name, setName] = useState("");
  const [tileSize, setTileSize] = useState<TileSize>(32);
  const taken = worlds.some((world) => world.name === name);
  const valid = isWorldPart(name) && !taken;
  const create = (event: FormEvent) => {
    event.preventDefault();
    if (valid) client.createWorld(name, tileSize);
  };

  return (
    <form className={styles.form} onSubmit={create}>
      <h3>
        <FormattedMessage id="worldMenu.newWorld" />
      </h3>
      <label htmlFor={id}>
        <FormattedMessage id="worldMenu.worldName" />
      </label>
      <input
        id={id}
        className={ui.input}
        value={name}
        placeholder={t({ id: "worldMenu.worldPlaceholder" })}
        autoFocus
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="off"
        onChange={(e) => setName(e.target.value.toLowerCase())}
      />
      {taken ? (
        <p className={styles.error} role="alert">
          <FormattedMessage id="notice.worldTaken" />
        </p>
      ) : (
        <p className={styles.hint}>
          <FormattedMessage id="worldMenu.worldNameHint" />
        </p>
      )}

      <fieldset className={styles.sizes}>
        <legend>
          <FormattedMessage id="worldMenu.tileSize" />
        </legend>
        {TILE_SIZES.map((size) => (
          <label key={size} className={styles.size}>
            <input
              type="radio"
              name={`${id}-size`}
              checked={tileSize === size}
              onChange={() => setTileSize(size)}
            />
            <Tree size={size} />
            <strong>{size} px</strong>
            <small>
              <FormattedMessage id={`worldMenu.size.${size}`} />
            </small>
          </label>
        ))}
      </fieldset>
      <p className={styles.hint}>
        <FormattedMessage id="worldMenu.tileSizeHint" />
      </p>
      <p className={styles.note}>
        <FontAwesomeIcon icon={faLock} />
        <FormattedMessage id="worldMenu.newWorldHint" />
      </p>
      <div className={styles.formButtons}>
        <button type="button" className={ui.button} onClick={onCancel}>
          <FormattedMessage id="worldMenu.cancel" />
        </button>
        <button className={`${ui.button} ${ui.primary}`} disabled={!valid}>
          <FormattedMessage id="worldMenu.createWorld" />
        </button>
      </div>
    </form>
  );
}

type TileSize = (typeof TILE_SIZES)[number];

/** x, y, width, height and color. */
type Block = [number, number, number, number, string];

const LIGHT = "#5cb34a";
const LEAVES = "#2d7a2a";
const SHADE = "#1f5a1a";
const TRUNK = "#6b4a2a";

/** The same tree with more pixels, to compare the tile sizes. */
const TREES: Record<TileSize, { pixels: number; blocks: Block[] }> = {
  16: {
    pixels: 4,
    blocks: [
      [1, 0, 2, 1, LEAVES],
      [0, 1, 4, 1, LEAVES],
      [1, 2, 2, 2, TRUNK],
    ],
  },
  24: {
    pixels: 6,
    blocks: [
      [1, 0, 4, 1, LEAVES],
      [0, 1, 6, 2, LEAVES],
      [1, 1, 1, 1, LIGHT],
      [1, 3, 4, 1, SHADE],
      [2, 4, 2, 2, TRUNK],
    ],
  },
  32: {
    pixels: 8,
    blocks: [
      [2, 0, 4, 1, LEAVES],
      [1, 1, 6, 3, LEAVES],
      [2, 1, 1, 1, LIGHT],
      [3, 2, 1, 1, LIGHT],
      [5, 3, 1, 1, SHADE],
      [2, 4, 4, 1, SHADE],
      [3, 5, 2, 3, TRUNK],
      [4, 5, 1, 3, "#4a3018"],
    ],
  },
};

function Tree({ size }: { size: TileSize }) {
  const { pixels, blocks } = TREES[size];
  return (
    <svg
      viewBox={`0 0 ${pixels} ${pixels}`}
      width={48}
      height={48}
      shapeRendering="crispEdges"
      aria-hidden
    >
      {blocks.map(([x, y, width, height, fill], i) => (
        <rect key={i} {...{ x, y, width, height, fill }} />
      ))}
    </svg>
  );
}
