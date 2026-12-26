import {
  Accessibility,
  defaultPreset,
  type DragDropManager,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  KeyboardSensor,
  PointerActivationConstraints,
  PointerSensor,
} from "@dnd-kit/dom";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable } from "@dnd-kit/react/sortable";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useIntl } from "react-intl";

import type { LibraryItem } from "../../shared/protocol.ts";
import { onEscape } from "./escape.ts";

const SENSORS = [
  PointerSensor.configure({
    // A click still uses the tile, and a finger can still scroll the list.
    activationConstraints: ({ pointerType }) => [
      pointerType === "touch"
        ? new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })
        : new PointerActivationConstraints.Distance({ value: 5 }),
    ],
  }),
  KeyboardSensor.configure({
    keyboardCodes: {
      // Not Enter, which uses the tile.
      start: ["Space"],
      cancel: ["Escape"],
      end: ["Space", "Enter", "Tab"],
      up: ["ArrowUp"],
      down: ["ArrowDown"],
      left: ["ArrowLeft"],
      right: ["ArrowRight"],
    },
  }),
];

/**
 * A list of saved tiles that players can drag into another order. The entries
 * are sortables of dnd-kit, with the name of their tile as data.
 */
export function TileSorting({
  className,
  items,
  onMove,
  children,
}: {
  className: string;
  items: LibraryItem[];
  /** `item` goes to where `to` is. */
  onMove: (item: LibraryItem, to: LibraryItem) => void;
  children: ReactNode;
}) {
  const { formatMessage: t } = useIntl();
  const [dragging, setDragging] = useState<DragDropManager | null>(null);

  // The panel gets the key first and would close.
  useEffect(() => {
    if (!dragging) return;
    return onEscape(() => {
      void dragging.actions.stop({ canceled: true });
      return true;
    });
  }, [dragging]);

  const plugins = useMemo(
    () => [
      ...defaultPreset.plugins,
      Accessibility.configure({
        screenReaderInstructions: {
          draggable: t({ id: "library.moveInstructions" }),
        },
        announcements: {
          dragstart: ({ operation: { source } }: DragStartEvent) =>
            isSortable(source)
              ? t({ id: "library.moveStart" }, placeOf(source))
              : undefined,
          dragover: ({ operation: { source, target } }: DragOverEvent) =>
            isSortable(source) && isSortable(target) && source.id !== target.id
              ? t(
                  { id: "library.moveOver" },
                  { ...placeOf(source), place: target.index + 1 },
                )
              : undefined,
          dragend: ({ operation: { source }, canceled }: DragEndEvent) =>
            isSortable(source)
              ? t(
                  { id: canceled ? "library.moveCancel" : "library.moveEnd" },
                  placeOf(source),
                )
              : undefined,
        },
      }),
    ],
    [t],
  );

  return (
    <DragDropProvider
      sensors={SENSORS}
      plugins={plugins}
      onDragStart={(_, manager) => setDragging(manager)}
      onDragEnd={({ canceled, operation: { source } }) => {
        setDragging(null);
        if (canceled || !isSortable(source)) return;
        const item = items.find(({ id }) => id === source.id);
        const to = items[source.index];
        if (item && to && item !== to) onMove(item, to);
      }}
    >
      <ul
        className={className}
        // The arrow keys move the tile then, not the player.
        onKeyDown={dragging ? (event) => event.stopPropagation() : undefined}
      >
        {children}
      </ul>
    </DragDropProvider>
  );
}

function placeOf(source: { index: number; data: { name?: string } }) {
  return { name: source.data.name, place: source.index + 1 };
}
