import { useState } from "react";

const UNDO_LIMIT = 100;

/** Undo and redo for a value that lives somewhere else. */
export function useHistory<T>(current: () => T, apply: (value: T) => void) {
  const [past, setPast] = useState<T[]>([]);
  const [future, setFuture] = useState<T[]>([]);

  return {
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    /** Call before changing the value. */
    addStep() {
      const before = current();
      setPast((steps) => [...steps.slice(1 - UNDO_LIMIT), before]);
      setFuture([]);
    },
    undo() {
      if (!past.length) return;
      setFuture([current(), ...future]);
      setPast(past.slice(0, -1));
      apply(past[past.length - 1]);
    },
    redo() {
      if (!future.length) return;
      setPast([...past, current()]);
      setFuture(future.slice(1));
      apply(future[0]);
    },
    clear() {
      setPast([]);
      setFuture([]);
    },
  };
}

export type History = Pick<
  ReturnType<typeof useHistory>,
  "undo" | "redo" | "canUndo" | "canRedo"
>;
