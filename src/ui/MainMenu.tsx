import { useMemo, useRef, useState } from "react";
import { FormattedMessage, useIntl } from "react-intl";

import { CHARACTERS } from "../../shared/characters.ts";
import { AVATAR_SIZE } from "../../shared/protocol.ts";
import { defaultAvatar, inCircle } from "../game/avatar.ts";
import type { GameClient, UiState } from "../game/GameClient.ts";
import { colorAt, type Pixels, type Point } from "../game/paint.ts";
import { pixelsToCanvas, TRANSPARENT } from "../game/pixels.ts";
import { sheetUrl } from "../game/sprites.ts";
import { Avatar } from "./Avatar.tsx";
import { FooterLinks } from "./FooterLinks.tsx";
import styles from "./MainMenu.module.css";
import { PaintCanvas } from "./PaintCanvas.tsx";
import panel from "./SidePanel.module.css";
import { SidePanel } from "./SidePanel.tsx";
import { ToolButtons } from "./ToolButtons.tsx";
import { ToolOptions } from "./ToolOptions.tsx";
import ui from "./ui.module.css";
import { useCellSize } from "./useCellSize.ts";
import { useHistory } from "./useHistory.ts";
import { usePaintTools } from "./usePaintTools.ts";

/** How strongly the part of the picture that doesn't show is darkened. */
const OUTSIDE = "rgba(0,0,0,0.65)";

/** The account: profile picture, how the player signs in, and logging out. */
export function MainMenu({
  client,
  ui: state,
}: {
  client: GameClient;
  ui: UiState;
}) {
  const { formatMessage: t, formatDate } = useIntl();
  const name = state.savedName ?? "";
  const fallback = useMemo(() => defaultAvatar(name), [name]);
  const avatar = state.avatar ?? fallback;
  const [editing, setEditing] = useState(false);

  return (
    <SidePanel
      client={client}
      label={t({ id: "menu.title" })}
      title={<FormattedMessage id="menu.title" />}
      onClose={() => client.closeMenu()}
    >
      {editing ? (
        <AvatarEditor
          client={client}
          start={avatar}
          onDone={() => setEditing(false)}
        />
      ) : (
        <>
          <section className={styles.profile}>
            <Avatar pixels={avatar} scale={3} />
            <div className={styles.who}>
              <strong>{name}</strong>
              <button className={ui.button} onClick={() => setEditing(true)}>
                <FormattedMessage id="menu.editPicture" />
              </button>
            </div>
          </section>

          <section className={panel.section}>
            <h3 className={panel.heading}>
              <FormattedMessage id="menu.character" />
            </h3>
            <div className={styles.characters} role="group">
              {CHARACTERS.map((character) => (
                <button
                  key={character}
                  className={`${ui.button} ${styles.character}`}
                  aria-pressed={state.character === character}
                  onClick={() => client.setCharacter(character)}
                >
                  <span
                    className={styles.sprite}
                    style={{ backgroundImage: `url(${sheetUrl(character)})` }}
                    aria-hidden
                  />
                  <FormattedMessage id={`character.${character}`} />
                </button>
              ))}
            </div>
          </section>

          <section className={panel.section}>
            <h3 className={panel.heading}>
              <FormattedMessage id="menu.account" />
            </h3>
            <dl className={styles.details}>
              <dt>
                <FormattedMessage id="menu.since" />
              </dt>
              <dd>
                {state.since !== null &&
                  formatDate(state.since, { dateStyle: "long" })}
              </dd>
              <dt>
                <FormattedMessage id="menu.password" />
              </dt>
              <dd>
                <FormattedMessage
                  id={
                    state.hasPassword ? "menu.passwordYes" : "menu.passwordNo"
                  }
                />
              </dd>
              <dt>
                <FormattedMessage id="menu.google" />
              </dt>
              <dd>
                {state.hasGoogle ? (
                  <FormattedMessage id="menu.googleOn" />
                ) : (
                  <>
                    <FormattedMessage id="menu.googleOff" />
                    <button
                      className={`${ui.button} ${ui.tool} ${styles.connect}`}
                      onClick={() => location.assign(client.googleUrl(true))}
                    >
                      <FormattedMessage id="hud.connectGoogle" />
                    </button>
                  </>
                )}
              </dd>
            </dl>
          </section>

          <FooterLinks className={styles.links} />
        </>
      )}

      <footer className={panel.footer}>
        <button
          className={`${ui.button} ${ui.danger}`}
          onClick={() => client.logout()}
        >
          <FormattedMessage id="hud.logout" />
        </button>
        <span className={ui.spacer} />
        <button className={ui.button} onClick={() => client.closeMenu()}>
          <FormattedMessage id="editor.close" />
        </button>
      </footer>
    </SidePanel>
  );
}

/** Black around the picture, and the part outside the circle darkened. */
function drawAvatar(ctx: CanvasRenderingContext2D, pixels: Pixels) {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, AVATAR_SIZE + 2, AVATAR_SIZE + 2);
  ctx.drawImage(pixelsToCanvas(pixels, AVATAR_SIZE), 1, 1);
  ctx.fillStyle = OUTSIDE;
  for (let y = 0; y < AVATAR_SIZE; y++) {
    for (let x = 0; x < AVATAR_SIZE; x++) {
      if (!inCircle(x, y)) ctx.fillRect(x + 1, y + 1, 1, 1);
    }
  }
}

/**
 * The same editor as for a bottom layer: no transparency. Every change is
 * the profile picture right away.
 */
function AvatarEditor({
  client,
  start,
  onDone,
}: {
  client: GameClient;
  start: Pixels;
  onDone: () => void;
}) {
  const tools = usePaintTools("opaque", TRANSPARENT);
  const cellSize = useCellSize(AVATAR_SIZE);
  /** Up to date even within a fast stroke. */
  const latest = useRef(start);
  const [version, setVersion] = useState(0);

  const show = (pixels: Pixels) => {
    latest.current = pixels;
    client.setAvatar(pixels);
    setVersion((v) => v + 1);
  };
  const history = useHistory(() => latest.current, show);
  const paint = (pixels: Pixels, newStep: boolean) => {
    if (newStep) history.addStep();
    show(pixels);
  };
  const pictureColorAt = (point: Point) => {
    const { x, y } = point;
    if (Math.min(x, y) < 0 || Math.max(x, y) >= AVATAR_SIZE) return null;
    return colorAt(latest.current, point);
  };

  return (
    <div className={panel.body}>
      <div
        className={panel.canvasColumn}
        style={{ width: (AVATAR_SIZE + 2) * cellSize }}
      >
        <ToolButtons tools={tools} />
        <PaintCanvas
          tools={tools}
          tileSize={AVATAR_SIZE}
          cellSize={cellSize}
          blank={false}
          getPixels={() => latest.current}
          onPaint={paint}
          colorAt={pictureColorAt}
          draw={(ctx) => drawAvatar(ctx, latest.current)}
          version={String(version)}
          target="avatar"
          history={history}
        />
        <p className={panel.hint}>
          <FormattedMessage id="menu.pictureHint" />
        </p>
      </div>
      <div className={panel.side}>
        <ToolOptions tools={tools} />
        <button className={`${ui.button} ${ui.primary}`} onClick={onDone}>
          <FormattedMessage id="menu.pictureDone" />
        </button>
      </div>
    </div>
  );
}
