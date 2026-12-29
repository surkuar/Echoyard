"use client";

import { useEffect, useState } from "react";
import { Keyboard } from "lucide-react";
import { actionFor, shortcutTitle } from "@/lib/shortcuts";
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

/** The app-wide keyboard shortcuts and the dialogs they open (#97). */
export default function Shortcuts() {
  const [open, setOpen] = useState<Open>(null);
  const sidebar = useSidebar();

  const overrides = useAppStore((s) => s.shortcutOverrides);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const action = actionFor(e, overrides);
      const s = useAppStore.getState();
      switch (action) {
        case "palette":
          setOpen("palette");
          break;
        case "new":
          s.newDraft();
          break;
        case "close":
          s.closeTab(s.activeTabId);
          break;
        case "next":
          switchTab(1);
          break;
        case "previous":
          switchTab(-1);
          break;
        case "url":
          focusUrl();
          break;
        default:
          return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    // Give editors first refusal on the sidebar and help keys (e.g. toggle comment).
    const afterEditor = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      const action = actionFor(e, overrides);
      if (action === "shortcuts") setOpen("help");
      else if (action === "sidebar") sidebar.toggle();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keydown", afterEditor);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keydown", afterEditor);
    };
  });

  const close = () => setOpen(null);
  return (
    <>
      <button
        type="button"
        aria-label="Keyboard shortcuts"
        title={shortcutTitle("Keyboard shortcuts", "shortcuts", overrides)}
        onClick={(e) => {
          e.currentTarget.focus();
          setOpen("help");
        }}
        className="rounded-md p-2 text-fg-soft hover:bg-hover"
      >
        <Keyboard className="h-4 w-4" />
      </button>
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
