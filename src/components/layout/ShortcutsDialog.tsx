"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";

const SHORTCUTS: [string, string[]][] = [
  ["Command palette", ["Ctrl/⌘+K"]],
  ["Send the request", ["Ctrl/⌘+Enter"]],
  ["Save the request", ["Ctrl/⌘+S"]],
  ["New tab", ["Ctrl/⌘+T", "Alt+T"]],
  ["Close tab", ["Ctrl/⌘+W", "Alt+W"]],
  ["Next tab", ["Ctrl+Tab", "Ctrl/⌘+PageDown", "Alt+PageDown"]],
  ["Previous tab", ["Ctrl+Shift+Tab", "Ctrl/⌘+PageUp", "Alt+PageUp"]],
  ["Focus the URL bar", ["Ctrl/⌘+L"]],
  ["Show or hide the sidebar", ["Ctrl/⌘+B"]],
  ["Search inside an editor", ["Ctrl/⌘+F"]],
  ["This list", ["Ctrl/⌘+/"]],
];

export default function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-label="Keyboard shortcuts"
      className="m-auto w-[min(30rem,92vw)] rounded-lg border border-line bg-raised p-4 text-fg shadow-2xl backdrop:bg-black/50"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">Keyboard shortcuts</h2>
        <button
          onClick={onClose}
          aria-label="Close"
          className="rounded p-1 text-muted hover:bg-hover hover:text-fg"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <table className="w-full text-sm">
        <tbody>
          {SHORTCUTS.map(([action, keys]) => (
            <tr key={action} className="border-t border-line-faint">
              <td className="py-1.5 pr-3">{action}</td>
              <td className="py-1.5 text-right">
                {keys.map((k) => (
                  <kbd
                    key={k}
                    className="ml-1 inline-block rounded border border-line-strong bg-panel px-1.5 py-0.5 font-mono text-[11px]"
                  >
                    {k}
                  </kbd>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-muted">
        Browsers keep Ctrl/⌘+T, Ctrl/⌘+W and tab switching for themselves, so
        use the Alt shortcuts there. The Ctrl/⌘ ones work when Echoyard runs as
        an installed app.
      </p>
    </dialog>
  );
}
