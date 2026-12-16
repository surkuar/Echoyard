"use client";

import { useEffect, useRef, useState } from "react";
import { isSecretName, newCapture } from "@/lib/captures";
import { CAPTURE_SCOPES, type CaptureScope } from "@/lib/types";
import { selectActiveEnvironment, useAppStore } from "@/store/useAppStore";

/** A value of the response the user wants to keep. */
export interface PickedValue {
  /** Where it is, as an assertion's target. */
  target: string;
  value: string;
  /** Suggested variable name. */
  name: string;
}

const SCOPE_LABELS: Record<CaptureScope, string> = {
  runtime: "Runtime (until reload)",
  environment: "Environment",
  collection: "Collection",
};

const input =
  "rounded-md border border-line-strong bg-panel px-2 py-1.5 text-sm outline-none focus:border-brand-500";

/** "Set as variable…" for a value of the response (#89). */
export default function SetVariableDialog({
  picked,
  onClose,
}: {
  picked: PickedValue;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const environment = useAppStore(selectActiveEnvironment);
  const saved = useAppStore((s) => !!s.draft.savedId);
  const [name, setName] = useState(() => picked.name.replace(/[^\w.$-]/g, "_"));
  const [scope, setScope] = useState<CaptureScope>(
    environment ? "environment" : "runtime",
  );
  // Follows the name until the user decides.
  const [secret, setSecret] = useState<boolean>();
  const [sticky, setSticky] = useState(false);
  const hidden = secret ?? isSecretName(name);
  const valid = /^[\w.$-]+$/.test(name);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const available = (s: CaptureScope) =>
    s === "environment" ? !!environment : s === "collection" ? saved : true;

  const save = () => {
    const s = useAppStore.getState();
    s.setVariableFromResponse({
      name,
      value: picked.value,
      scope,
      secret: hidden,
    });
    if (sticky)
      s.updateDraft({
        captures: [
          ...(s.draft.captures ?? []).filter((c) => c.name !== name),
          newCapture({ name, target: picked.target, scope, secret: hidden }),
        ],
      });
    onClose();
  };

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-label="Set as variable"
      className="m-auto w-[min(26rem,92vw)] rounded-lg border border-line bg-raised p-4 text-fg shadow-2xl backdrop:bg-black/50"
    >
      <form
        className="flex flex-col gap-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) save();
        }}
      >
        <h2 className="font-semibold">Set as variable</h2>
        <p className="truncate font-mono text-xs text-muted">{picked.target}</p>
        <label className="flex flex-col gap-1">
          Name
          <input
            className={input}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
          {!valid && (
            <span className="text-xs text-rose-600 dark:text-rose-400">
              Use letters, digits, _ - . or $.
            </span>
          )}
        </label>
        <label className="flex flex-col gap-1">
          Scope
          <select
            className={input}
            value={scope}
            onChange={(e) => setScope(e.target.value as CaptureScope)}
          >
            {CAPTURE_SCOPES.map((s) => (
              <option key={s} value={s} disabled={!available(s)}>
                {SCOPE_LABELS[s]}
                {s === "environment" && environment
                  ? `: ${environment.name}`
                  : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="accent-brand-500"
            checked={hidden}
            onChange={(e) => setSecret(e.target.checked)}
          />
          Secret (masked, and left out of exports)
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="accent-brand-500"
            checked={sticky}
            onChange={(e) => setSticky(e.target.checked)}
          />
          Set it again after every send of this request
        </label>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 hover:bg-hover"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!valid}
            className="rounded-md bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-500 disabled:opacity-50"
          >
            Set variable
          </button>
        </div>
      </form>
    </dialog>
  );
}
