import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faChevronDown,
  faChevronRight,
} from "@fortawesome/sharp-solid-svg-icons";
import { type ReactNode, useId } from "react";

import styles from "./Fold.module.css";

/** A section that opens and closes. Its value shows also while it is closed. */
export function Fold({
  title,
  value,
  open,
  onToggle,
  children,
}: {
  title: ReactNode;
  value: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={styles.fold}>
      <button
        className={styles.summary}
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
      >
        <span>
          <strong>{title}</strong>
          <small>{value}</small>
        </span>
        <FontAwesomeIcon icon={open ? faChevronDown : faChevronRight} />
      </button>
      <div id={id} className={styles.content} hidden={!open}>
        {open && children}
      </div>
    </section>
  );
}
