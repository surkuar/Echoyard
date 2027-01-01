"use client";

import { useEffect, useRef, useState } from "react";
import { ASSERT_TYPES, newAssertion, OPERATOR_LABELS } from "@/lib/assertions";
import {
  assertionExpected,
  hasAssertionPlaceholder,
  RESPONSE_ASSERT_OPERATORS,
  type AssertionPick,
} from "@/lib/responseAssertion";
import type { AssertOperator } from "@/lib/types";
import { useAppStore } from "@/store/useAppStore";

const input =
  "rounded-md border border-line-strong bg-panel px-2 py-1.5 text-sm outline-none focus:border-brand-500";

export default function AddAssertionDialog({
  picked,
  tabId,
  draftId,
  onClose,
}: {
  picked: AssertionPick;
  tabId: string;
  draftId: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [operator, setOperator] = useState<AssertOperator>("eq");
  const [expected, setExpected] = useState(() =>
    assertionExpected(picked.value, "eq"),
  );
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const current = useAppStore(
    (s) => s.activeTabId === tabId && s.draft.id === draftId,
  );
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-label="Add assertion"
      className="m-auto w-[min(26rem,92vw)] rounded-lg border border-line bg-raised p-4 text-fg shadow-2xl backdrop:bg-black/50"
    >
      <form
        className="flex flex-col gap-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (
            useAppStore
              .getState()
              .appendResponseAssertion(
                tabId,
                draftId,
                newAssertion({ target: picked.target, operator, expected }),
              )
          )
            onClose();
        }}
      >
        <h2 className="font-semibold">Add assertion</h2>
        <p className="font-mono text-xs break-all text-muted">
          {picked.target}
        </p>
        <label className="flex flex-col gap-1">
          Operator
          <select
            className={input}
            autoFocus
            value={operator}
            onChange={(e) => {
              const next = e.target.value as AssertOperator;
              setOperator(next);
              setExpected(assertionExpected(picked.value, next));
            }}
          >
            {RESPONSE_ASSERT_OPERATORS.map((o) => (
              <option key={o} value={o}>
                {OPERATOR_LABELS[o]}
              </option>
            ))}
          </select>
        </label>
        {operator !== "isDefined" && (
          <label className="flex flex-col gap-1">
            Expected value
            {operator === "isType" ? (
              <select
                className={input}
                value={expected}
                onChange={(e) => setExpected(e.target.value)}
              >
                {ASSERT_TYPES.map((type) => (
                  <option key={type}>{type}</option>
                ))}
              </select>
            ) : (
              <textarea
                className={input}
                rows={3}
                value={expected}
                onChange={(e) => setExpected(e.target.value)}
              />
            )}
          </label>
        )}
        {hasAssertionPlaceholder(expected) && (
          <p
            role="alert"
            className="text-xs text-amber-700 dark:text-amber-300"
          >
            This expected value contains a variable placeholder. It will be
            substituted when assertions run, not compared as literal text. Edit
            the value if this is not what you want.
          </p>
        )}
        <p className="text-xs text-muted">
          Expected values are saved with the request and can appear in exports.
          Do not use secrets.
        </p>
        {!current && (
          <p role="alert" className="text-xs text-muted">
            The request changed. Close this dialog and pick the response again.
          </p>
        )}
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
            disabled={!current}
            className="rounded-md bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-500 disabled:opacity-50"
          >
            Add assertion
          </button>
        </div>
      </form>
    </dialog>
  );
}
