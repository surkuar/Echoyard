import { expect, it } from "vitest";
import {
  actionFor,
  browserShortcut,
  conflict,
  keysFor,
  shortcutKey,
  shortcutTitle,
} from "./shortcuts";

const ctrl = {
  ctrlKey: true,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  isComposing: false,
  key: "k",
  code: "KeyK",
};

it("keeps Ctrl and Command equivalents and the alternate tab keys", () => {
  expect(actionFor(ctrl, {})).toBe("palette");
  expect(actionFor({ ...ctrl, ctrlKey: false, metaKey: true }, {})).toBe(
    "palette",
  );
  expect(actionFor({ ...ctrl, key: "Tab", shiftKey: true }, {})).toBe(
    "previous",
  );
  expect(actionFor({ ...ctrl, key: "PageDown" }, {})).toBe("next");
  const optionT = {
    ...ctrl,
    ctrlKey: false,
    altKey: true,
    key: "†",
    code: "KeyT",
  };
  expect(actionFor(optionT, {})).toBe("new");
  expect(actionFor(optionT, { new: null })).toBeUndefined();
  expect(actionFor(optionT, { new: "Ctrl/⌘+J" })).toBeUndefined();
});

it("does not turn typing, composition, modifier presses or AltGr into commands", () => {
  expect(shortcutKey({ ...ctrl, ctrlKey: false })).toBeNull();
  expect(shortcutKey({ ...ctrl, isComposing: true })).toBeNull();
  expect(shortcutKey({ ...ctrl, key: "Control" })).toBeNull();
  expect(shortcutKey({ ...ctrl, altKey: true })).toBeNull();
});

it("detects collisions on aliases and resets but allows a disabled binding to be reused", () => {
  expect(conflict("save", ["Alt+W"], {})).toBe("Close tab");
  expect(conflict("save", ["Alt+W"], { close: null })).toBeUndefined();
  expect(conflict("close", keysFor("close", {}), { save: "Alt+W" })).toBe(
    "Save the request",
  );
  expect(shortcutTitle("Close", "close", { close: null })).toBe("Close");
  expect(browserShortcut("Ctrl/⌘+W")).toBe(true);
  expect(browserShortcut("Alt+Y")).toBe(false);
});
