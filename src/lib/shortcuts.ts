export const shortcuts = {
  palette: { label: "Command palette", keys: ["Ctrl/⌘+K"] },
  send: { label: "Send the request", keys: ["Ctrl/⌘+Enter"] },
  save: { label: "Save the request", keys: ["Ctrl/⌘+S"] },
  new: { label: "New tab", keys: ["Ctrl/⌘+T", "Alt+T"] },
  close: { label: "Close tab", keys: ["Ctrl/⌘+W", "Alt+W"] },
  next: {
    label: "Next tab",
    keys: ["Ctrl/⌘+Tab", "Ctrl/⌘+PageDown", "Alt+PageDown"],
  },
  previous: {
    label: "Previous tab",
    keys: ["Ctrl/⌘+Shift+Tab", "Ctrl/⌘+PageUp", "Alt+PageUp"],
  },
  url: { label: "Focus the URL bar", keys: ["Ctrl/⌘+L"] },
  sidebar: { label: "Show or hide the sidebar", keys: ["Ctrl/⌘+B"] },
  shortcuts: { label: "Keyboard shortcuts", keys: ["Ctrl/⌘+/"] },
};

export type Action = keyof typeof shortcuts;
/** An override replaces all aliases. Null turns the action off. */
export type ShortcutOverrides = Partial<Record<Action, string | null>>;
export const actions = Object.keys(shortcuts) as Action[];

export function keysFor(action: Action, overrides: ShortcutOverrides) {
  const key = overrides[action];
  if (key === null) return [];
  return key ? [key] : shortcuts[action].keys;
}

export function shortcutTitle(
  label: string,
  action: Action,
  overrides: ShortcutOverrides,
) {
  const hint = keysFor(action, overrides).join(" or ");
  return hint ? `${label} (${hint})` : label;
}

type KeyPress = Pick<
  KeyboardEvent,
  "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "key" | "code" | "isComposing"
>;

/** Use the same spelling for capture, matching, conflicts and display. */
export function shortcutKey(e: KeyPress): string | null {
  const mod = e.ctrlKey || e.metaKey;
  // Don't bind plain typing or Ctrl+Alt (AltGr on many layouts).
  if (e.isComposing || (!mod && !e.altKey) || (mod && e.altKey)) return null;
  if (
    [
      "Alt",
      "Control",
      "Shift",
      "Meta",
      "AltGraph",
      "Escape",
      "Dead",
      "Unidentified",
    ].includes(e.key)
  )
    return null;
  // Option can change the character produced by a letter key on macOS.
  let key = e.altKey && /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : e.key;
  if (key.length === 1) key = key === " " ? "Space" : key.toUpperCase();
  return `${e.altKey ? "Alt" : "Ctrl/⌘"}+${e.shiftKey ? "Shift+" : ""}${key}`;
}

export function actionFor(
  e: KeyPress & { target?: EventTarget | null },
  overrides: ShortcutOverrides,
) {
  const key = shortcutKey(e);
  if (!key) return;
  const action = actions.find((a) => keysFor(a, overrides).includes(key));
  // Keep the existing editor shortcuts. In particular a new binding must
  // not intercept CodeMirror's search or comment keys in the capture phase.
  if (
    action &&
    overrides[action] &&
    e.target &&
    e.target instanceof Element &&
    e.target.closest(".cm-editor")
  )
    return;
  return action;
}

export function conflict(
  action: Action,
  keys: string[],
  overrides: ShortcutOverrides,
) {
  const other = actions.find(
    (a) => a !== action && keysFor(a, overrides).some((k) => keys.includes(k)),
  );
  return other ? shortcuts[other].label : undefined;
}

export function browserShortcut(key: string) {
  return (
    /^Ctrl\/⌘\+(Shift\+)?(T|W|N|R|L|Tab|PageUp|PageDown|F|P|[1-9])$/.test(
      key,
    ) || /^Alt\+(ArrowLeft|ArrowRight)$/.test(key)
  );
}
