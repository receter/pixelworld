import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
} from "react";
import { useIntl } from "react-intl";

import { isTyping } from "../game/dom.ts";
import type { GameClient } from "../game/GameClient.ts";
import { cancelSomething } from "./escape.ts";
import styles from "./SidePanel.module.css";
import ui from "./ui.module.css";

interface Props {
  client: GameClient;
  label: string;
  title: ReactNode;
  badges?: ReactNode[];
  /** Keeps the panel's state, but neither shows it nor listens to keys. */
  hidden?: boolean;
  onClose: () => void;
  children: ReactNode;
}

/** The panel on the right side of edit mode, with a title and a close button. */
export function SidePanel({
  client,
  label,
  title,
  badges = [],
  hidden = false,
  onClose,
  children,
}: Props) {
  const { formatMessage: t } = useIntl();

  // Tell the camera how much of the screen the panel covers.
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current!;
    const update = () => {
      if (panel.hidden) return;
      client.setRightInset(panel.offsetWidth && panel.offsetWidth + 16);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    return () => {
      observer.disconnect();
      client.setRightInset(0);
    };
  }, [client]);

  // Capture phase, so Escape closes the panel before the game sees it (the game
  // would otherwise leave edit mode).
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || hidden) return;
    event.stopImmediatePropagation();
    if (isTyping(event.target)) (event.target as HTMLElement).blur();
    else if (!cancelSomething()) onClose();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  return (
    <aside
      ref={ref}
      className={`${ui.panel} ${styles.panel}`}
      hidden={hidden}
      aria-label={label}
    >
      <header className={styles.header}>
        <h2 className={styles.title}>{title}</h2>
        {badges.map(
          (badge, i) =>
            badge && (
              <span key={i} className={styles.badge}>
                {badge}
              </span>
            ),
        )}
        <button
          className={`${ui.button} ${styles.close}`}
          onClick={onClose}
          aria-label={t({ id: "editor.close" })}
          title={t({ id: "editor.closeHint" })}
        >
          ×
        </button>
      </header>
      {children}
    </aside>
  );
}
