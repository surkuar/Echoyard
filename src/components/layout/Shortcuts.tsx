"use client";

import { useEffect, useState } from "react";
import ImportDialog from "@/components/import/ImportDialog";
import { selectTabs, useAppStore } from "@/store/useAppStore";
import CommandPalette from "./CommandPalette";
import ShortcutsDialog from "./ShortcutsDialog";
import { useSidebar } from "./useSidebar";

type Open = "palette" | "help" | "import" | null;

/** Activate the tab `step` places along from the open one, wrapping round. */
function switchTab(step: number) {
  const s = useAppStore.getState();
  const tabs = selectTabs(s);
  const at = tabs.findIndex((t) => t.id === s.activeTabId);
  s.activateTab(tabs[(at + step + tabs.length) % tabs.length].id);
}

function focusUrl() {
  const input = document.querySelector<HTMLInputElement>(
    '[aria-label="Request URL"]',
  );
  input?.focus();
  input?.select();
}

/**
 * The action for a key press, if it's one of ours. Browsers keep Ctrl+T,
 * Ctrl+W and Ctrl+Tab for themselves (except in an installed app window), so
 * each of those has an Alt shortcut too.
 */
function actionFor(e: KeyboardEvent): (() => void) | "palette" | null {
  const s = useAppStore.getState();
  const close = () => s.closeTab(s.activeTabId);
  if (e.altKey) {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return null;
    // By position, since Option changes the letter typed on a Mac.
    if (e.code === "KeyT") return s.newDraft;
    if (e.code === "KeyW") return close;
    if (e.code === "PageDown") return () => switchTab(1);
    if (e.code === "PageUp") return () => switchTab(-1);
    return null;
  }
  if (!e.ctrlKey && !e.metaKey) return null;
  if (e.key === "Tab") return () => switchTab(e.shiftKey ? -1 : 1);
  if (e.key === "PageDown") return () => switchTab(1);
  if (e.key === "PageUp") return () => switchTab(-1);
  if (e.shiftKey) return null;
  switch (e.key.toLowerCase()) {
    case "k":
      return "palette";
    case "t":
      return s.newDraft;
    case "w":
      return close;
    case "l":
      return focusUrl;
    default:
      return null;
  }
}

/** The app-wide keyboard shortcuts and the dialogs they open (#97). */
export default function Shortcuts() {
  const [open, setOpen] = useState<Open>(null);
  const sidebar = useSidebar();

  useEffect(() => {
    // Capture phase: these win over an editor's own use of the same keys.
    const onKey = (e: KeyboardEvent) => {
      // Not while a dialog is open: it has the user's attention.
      if (document.querySelector("dialog[open]")) return;
      const action = actionFor(e);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      if (action === "palette") setOpen("palette");
      else action();
    };
    // Ctrl/Cmd+/ waits for the editors: in one, it toggles a comment.
    const onHelp = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.key !== "/") return;
      if (!e.ctrlKey && !e.metaKey) return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      setOpen("help");
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keydown", onHelp);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keydown", onHelp);
    };
  }, []);

  const close = () => setOpen(null);
  return (
    <>
      {open === "palette" && (
        <CommandPalette
          onClose={close}
          onImport={() => setOpen("import")}
          onShortcuts={() => setOpen("help")}
          onToggleSidebar={sidebar.toggle}
        />
      )}
      {open === "help" && <ShortcutsDialog onClose={close} />}
      {open === "import" && <ImportDialog onClose={close} />}
    </>
  );
}
