/**
 * Things inside a side panel that Escape cancels, such as a selection, before
 * it closes the panel. The panel asks them first, newest first.
 */
const cancels = new Set<() => boolean>();

/** `cancel` returns whether there was something to cancel. */
export function onEscape(cancel: () => boolean) {
  cancels.add(cancel);
  return () => {
    cancels.delete(cancel);
  };
}

/** Whether something took the Escape key. */
export function cancelSomething(): boolean {
  return [...cancels].reverse().some((cancel) => cancel());
}
