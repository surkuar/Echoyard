"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { X, RotateCcw, Ban } from "lucide-react";
import {
  actions,
  browserShortcut,
  conflict,
  keysFor,
  shortcutKey,
  shortcuts,
  type Action,
} from "@/lib/shortcuts";
import { useAppStore } from "@/store/useAppStore";

export default function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const overrides = useAppStore((s) => s.shortcutOverrides);
  const setOverrides = useAppStore((s) => s.setShortcutOverrides);
  const [recording, record] = useState<Action | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  function change(action: Action, key: string | null | undefined) {
    const next = { ...overrides };
    if (key === undefined) delete next[action];
    else next[action] = key;
    const other = conflict(action, keysFor(action, next), overrides);
    if (other) {
      setMessage(
        `Already used by “${other}”. Change or disable that shortcut first.`,
      );
      return;
    }
    setOverrides(next);
    record(null);
    setMessage(
      key && browserShortcut(key)
        ? `Your browser may use ${key} before Echoyard can see it.`
        : "",
    );
  }

  function capture(e: KeyboardEvent<HTMLButtonElement>, action: Action) {
    if (recording !== action) return;
    if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") {
      record(null);
      setMessage("");
      return;
    }
    if (e.repeat || ["Control", "Meta", "Alt", "Shift"].includes(e.key)) return;
    const key = shortcutKey(e.nativeEvent);
    if (key) change(action, key);
    else setMessage("Use Ctrl or ⌘ with a key, or Alt with a key.");
  }

  function close() {
    ref.current?.close();
    onClose();
  }

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-label="Keyboard shortcuts"
      className="m-auto w-[min(37rem,94vw)] rounded-lg border border-line bg-raised p-4 text-fg shadow-2xl backdrop:bg-black/50"
    >
      <div className="mb-2 flex items-center gap-2">
        <h2 className="flex-1 font-semibold">Keyboard shortcuts</h2>
        <button
          className="rounded px-2 py-1 text-xs hover:bg-hover disabled:text-muted"
          disabled={Object.keys(overrides).length === 0}
          onClick={() => {
            setOverrides({});
            setMessage("");
          }}
        >
          Reset all
        </button>
        <button
          onClick={close}
          aria-label="Close"
          className="rounded p-1 text-muted hover:bg-hover hover:text-fg"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <p className="mb-3 text-xs text-muted">
        Choose an action, then press a combination with Ctrl, ⌘ or Alt. Escape
        cancels. Changes apply in this browser.
      </p>
      <table className="w-full text-sm">
        <tbody>
          {actions.map((action) => {
            const label = shortcuts[action].label;
            const keys = keysFor(action, overrides);
            const active = recording === action;
            return (
              <tr key={action} className="border-t border-line-faint">
                <td>
                  <button
                    className="flex w-full flex-col items-start gap-1 rounded p-2 text-left hover:bg-hover aria-pressed:bg-hover sm:flex-row sm:items-center sm:justify-between sm:gap-2"
                    aria-label={`Change ${label}`}
                    aria-describedby={`keys-${action}`}
                    aria-pressed={active}
                    onClick={(e) => {
                      e.currentTarget.focus();
                      setMessage("");
                      record(active ? null : action);
                    }}
                    onKeyDown={(e) => capture(e, action)}
                    onBlur={() => record(null)}
                  >
                    {label}
                    <span
                      id={`keys-${action}`}
                      className="flex min-w-0 flex-wrap gap-1 text-xs text-muted sm:justify-end"
                    >
                      {active
                        ? "Press keys…"
                        : keys.length
                          ? keys.map((k) => (
                              <kbd
                                key={k}
                                className="rounded border border-line-strong bg-panel px-1.5 py-0.5 font-mono text-[11px] wrap-anywhere"
                              >
                                {k}
                              </kbd>
                            ))
                          : "Off"}
                    </span>
                  </button>
                </td>
                <td className="w-8">
                  <button
                    aria-label={`Disable ${label}`}
                    title="Disable"
                    disabled={!keys.length}
                    onClick={() => change(action, null)}
                    className="rounded p-2 text-muted hover:bg-hover hover:text-fg disabled:opacity-40"
                  >
                    <Ban className="h-3.5 w-3.5" />
                  </button>
                </td>
                <td className="w-8">
                  <button
                    aria-label={`Reset ${label}`}
                    title="Reset to default"
                    disabled={overrides[action] === undefined}
                    onClick={() => change(action, undefined)}
                    className="rounded p-2 text-muted hover:bg-hover hover:text-fg disabled:opacity-40"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p
        role="status"
        className="sticky bottom-0 bg-raised text-xs not-empty:py-2"
      >
        {message}
      </p>
      <p className="mt-3 text-xs text-muted">
        Browsers may keep tab shortcuts for themselves. Editor shortcuts such as
        Ctrl/⌘+F for search are unchanged.
      </p>
    </dialog>
  );
}
