// Inputs where letters and arrow keys type or move a caret. Checkboxes, color
// pickers and buttons don't, so game and editor shortcuts keep working there.
const TEXT_INPUT_TYPES = new Set([
  "text",
  "password",
  "email",
  "search",
  "url",
  "tel",
  "number",
]);

/** True when a key press belongs to a text field rather than to the game. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLInputElement) {
    return TEXT_INPUT_TYPES.has(target.type);
  }
  return target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}
