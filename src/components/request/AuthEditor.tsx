"use client";

import type { ReactNode } from "react";
import { switchAuthType, type AuthStash } from "@/lib/auth";
import type { AuthConfig } from "@/lib/types";
import { useAppStore } from "@/store/useAppStore";
import VariableInput from "@/components/ui/VariableInput";
import { useVariables } from "@/components/ui/useVariables";

/** A wrapper around VariableInput that looks like the other inputs. */
const variableBox =
  "flex rounded-md border border-line-strong focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/20";

const input =
  "w-full rounded-md border border-line-strong bg-transparent px-2.5 py-1.5 font-mono text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid grid-cols-[8rem_1fr] items-center gap-3 text-sm">
      <span className="text-muted">{label}</span>
      {children}
    </label>
  );
}

const TYPES: { value: AuthConfig["type"]; label: string }[] = [
  { value: "none", label: "No auth" },
  { value: "bearer", label: "Bearer token" },
  { value: "basic", label: "Basic auth" },
  { value: "apikey", label: "API key" },
];

/**
 * Values typed for other auth types, per open draft, so switching types and
 * back doesn't lose them (#20). Kept in memory only: just the selected type
 * is saved and sent.
 */
const stashes = new Map<string, AuthStash>();

export default function AuthEditor() {
  const auth = useAppStore((s) => s.draft.auth);
  const draftId = useAppStore((s) => s.draft.id);
  const updateDraft = useAppStore((s) => s.updateDraft);
  const set = (next: AuthConfig) => updateDraft({ auth: next });
  const vars = useVariables();

  return (
    <div className="flex max-w-xl flex-col gap-3">
      <Field label="Type">
        <select
          value={auth.type}
          onChange={(e) => {
            const switched = switchAuthType(
              auth,
              e.target.value as AuthConfig["type"],
              stashes.get(draftId) ?? {},
            );
            stashes.set(draftId, switched.stash);
            set(switched.auth);
          }}
          aria-label="Auth type"
          className={input + " font-sans"}
        >
          {TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </Field>

      {auth.type === "none" && (
        <p className="text-sm text-muted">
          This request does not use any authorization.
        </p>
      )}

      {auth.type === "bearer" && (
        <Field label="Token">
          <VariableInput
            value={auth.token}
            onChange={(token) => set({ ...auth, token })}
            variables={vars}
            placeholder="{{token}}"
            aria-label="Bearer token"
            size="form"
            className={variableBox}
          />
        </Field>
      )}

      {auth.type === "basic" && (
        <>
          <Field label="Username">
            <VariableInput
              value={auth.username}
              onChange={(username) => set({ ...auth, username })}
              variables={vars}
              aria-label="Username"
              size="form"
              className={variableBox}
            />
          </Field>
          <Field label="Password">
            <input
              type="password"
              value={auth.password}
              onChange={(e) => set({ ...auth, password: e.target.value })}
              aria-label="Password"
              autoComplete="new-password"
              className={input}
            />
          </Field>
        </>
      )}

      {auth.type === "apikey" && (
        <>
          <Field label="Key">
            <VariableInput
              value={auth.key}
              onChange={(key) => set({ ...auth, key })}
              variables={vars}
              aria-label="API key name"
              size="form"
              className={variableBox}
            />
          </Field>
          <Field label="Value">
            <VariableInput
              value={auth.value}
              onChange={(value) => set({ ...auth, value })}
              variables={vars}
              placeholder="{{apiKey}}"
              aria-label="API key value"
              size="form"
              className={variableBox}
            />
          </Field>
          <Field label="Add to">
            <select
              value={auth.addTo}
              onChange={(e) =>
                set({ ...auth, addTo: e.target.value as "header" | "query" })
              }
              aria-label="Add API key to"
              className={input + " font-sans"}
            >
              <option value="header">Header</option>
              <option value="query">Query parameters</option>
            </select>
          </Field>
        </>
      )}

      {auth.type !== "none" && (
        <p className="text-xs text-muted">
          You can use {"{{variables}}"} here. They are resolved from the active
          environment when you send.
        </p>
      )}
    </div>
  );
}
