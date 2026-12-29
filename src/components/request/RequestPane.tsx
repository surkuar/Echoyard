"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Code2,
  FilePlus2,
  Loader2,
  Plug,
  Save,
  Send,
  Square,
} from "lucide-react";
import { withEffectiveAuth } from "@/lib/auth";
import { actionFor, shortcutTitle } from "@/lib/shortcuts";
import { findNode } from "@/lib/tree";
import {
  COMMON_HEADERS,
  headerValueSuggestions,
} from "@/lib/headerSuggestions";
import { HTTP_METHODS, type HttpMethod } from "@/lib/types";
import { cn, METHOD_COLORS, methodBadge } from "@/lib/utils";
import { useVariables } from "@/components/ui/useVariables";
import { MAX_TIMEOUT_MS, clampTimeout } from "@/lib/timeout";
import { selectSending, useAppStore } from "@/store/useAppStore";
import DocsEditor from "@/components/ui/DocsEditor";
import KeyValueEditor from "@/components/ui/KeyValueEditor";
import { useSocketStore } from "@/store/useSocketStore";
import MessageEditor from "./MessageEditor";
import GrpcEditor from "./GrpcEditor";
import { isStreaming } from "@/lib/grpc/request";
import VariableInput from "@/components/ui/VariableInput";
import AuthEditor from "./AuthEditor";
import AssertionsEditor from "./AssertionsEditor";
import CapturesEditor from "./CapturesEditor";
import BodyEditor from "./BodyEditor";
import CodeDrawer from "./CodeDrawer";
import SaveDialog from "./SaveDialog";
import ScriptsEditor from "./ScriptsEditor";
import UnsavedChangesDialog from "./UnsavedChangesDialog";
import RequestTabs from "./RequestTabs";

const TABS = [
  "Params",
  "Auth",
  "Headers",
  "Body",
  "Message",
  "Variables",
  "Assertions",
  "Scripts",
  "Settings",
  "Docs",
] as const;
type Tab = (typeof TABS)[number];

/** The method selector's entries for a WebSocket and gRPC. */
const SOCKET = "WEBSOCKET";
const GRPC = "GRPC";
/** Tabs that only one kind of request has. */
const HTTP_ONLY: Tab[] = ["Body", "Assertions", "Scripts"];
const SOCKET_ONLY: Tab[] = ["Message"];
const NOT_GRPC: Tab[] = ["Params", "Body", "Scripts"];

export default function RequestPane() {
  const draft = useAppStore((s) => s.draft);
  const updateDraft = useAppStore((s) => s.updateDraft);
  const setUrl = useAppStore((s) => s.setUrl);
  const setParams = useAppStore((s) => s.setParams);
  const send = useAppStore((s) => s.send);
  const cancelSend = useAppStore((s) => s.cancelSend);
  const defaultTimeoutMs = useAppStore((s) => s.defaultTimeoutMs);
  const setDefaultTimeoutMs = useAppStore((s) => s.setDefaultTimeoutMs);
  const sending = useAppStore(selectSending);
  const [chosenTab, setTab] = useState<Tab>("Params");
  const socket = draft.kind === "websocket";
  const grpc = draft.kind === "grpc";
  const streaming = isStreaming(draft);
  /** Held open with a message log, rather than sent once. */
  const live = socket || streaming;
  const hidden: Tab[] = socket
    ? HTTP_ONLY
    : grpc
      ? [...NOT_GRPC, ...(streaming ? (["Assertions"] as const) : [])]
      : SOCKET_ONLY;
  // A tab the other kind of request had gives way to this kind's own.
  const tab = !hidden.includes(chosenTab)
    ? chosenTab
    : socket || grpc
      ? "Message"
      : "Body";
  const socketStatus = useSocketStore((s) => s.sessions[draft.id]?.status);
  const connect = useSocketStore((s) => s.connect);
  const disconnect = useSocketStore((s) => s.disconnect);
  const connected = socketStatus === "open" || socketStatus === "connecting";
  const collections = useAppStore((s) => s.collections);
  const saveDraft = useAppStore((s) => s.saveDraft);
  const newDraft = useAppStore((s) => s.newDraft);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [codeOpen, setCodeOpen] = useState(false);

  const saved = draft.savedId
    ? findNode(collections, draft.savedId)
    : undefined;
  const isSaved = saved?.type === "request";
  const dirty = useMemo(() => {
    if (saved?.type !== "request") return false;
    const strip = (r: typeof draft) =>
      JSON.stringify({ ...r, savedId: undefined });
    return strip(saved.request) !== strip(draft);
  }, [saved, draft]);

  const save = () => {
    if (saveDraft()) {
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1200);
    } else setSaving(true);
  };

  const shortcuts = useAppStore((s) => s.shortcutOverrides);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (actionFor(e, shortcuts) === "save") {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Send from anywhere in the request pane. Listen in the
  // capture phase, so the editors don't get to add a line first.
  const paneRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (actionFor(e, shortcuts) !== "send") return;
      // In a WebSocket's message editor it already sends the message.
      if (live || document.querySelector("dialog[open]")) return;
      const target = e.target as Node;
      if (target !== document.body && !paneRef.current?.contains(target))
        return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat && draft.url.trim() && !sending) void send();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const vars = useVariables();

  const badge = (t: Tab): string | number | null => {
    if (t === "Params")
      return draft.params.filter((p) => p.enabled && p.key).length || null;
    if (t === "Headers")
      return draft.headers.filter((h) => h.enabled && h.key).length || null;
    if (t === "Auth")
      return withEffectiveAuth(draft, collections).auth.type === "none"
        ? null
        : "•";
    if (t === "Body") return draft.body.mode === "none" ? null : "•";
    if (t === "Message") return draft.message ? "•" : null;
    if (t === "Variables")
      return draft.variables?.filter((v) => v.enabled && v.key).length || null;
    if (t === "Assertions")
      return (
        draft.assertions?.filter((a) => a.enabled && a.target.trim()).length ||
        null
      );
    if (t === "Scripts") return draft.scripts ? "•" : null;
    if (t === "Docs") return draft.docs ? "•" : null;
    if (t === "Settings")
      return draft.followRedirects === false ||
        draft.timeoutMs ||
        draft.sendCookies === false ||
        draft.skipTlsVerify
        ? "•"
        : null;
    return null;
  };

  return (
    <div ref={paneRef} className="flex h-full flex-col">
      <RequestTabs />
      <div className="flex items-center gap-2 px-3 pt-2 text-sm">
        <input
          value={draft.name}
          onChange={(e) => updateDraft({ name: e.target.value })}
          aria-label="Request name"
          className="min-w-0 flex-1 truncate rounded bg-transparent px-1 py-0.5 font-medium outline-none hover:bg-hover focus:bg-hover"
        />
        {isSaved ? (
          dirty && (
            <span
              className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400"
              title={shortcutTitle("Save", "save", shortcuts)}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              Unsaved changes
            </span>
          )
        ) : (
          <span className="text-xs text-muted">Draft</span>
        )}
        <button
          onClick={newDraft}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted hover:bg-hover hover:text-fg"
          title={shortcutTitle("New request", "new", shortcuts)}
        >
          <FilePlus2 className="h-3.5 w-3.5" />
          New
        </button>
      </div>
      <form
        className="flex gap-2 px-3 pt-1.5 pb-3"
        onKeyDown={(e) => {
          // Firefox can still submit the URL form after Send is disabled or rebound.
          if (
            !live &&
            shortcuts.send !== undefined &&
            e.key === "Enter" &&
            (e.ctrlKey || e.metaKey) &&
            !actionFor(e.nativeEvent, shortcuts)
          )
            e.preventDefault();
        }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!live) void send();
          else if (connected) disconnect(draft.id);
          else void connect(draft);
        }}
      >
        <div className="flex min-w-0 flex-1 rounded-md border border-line-strong focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/20">
          <select
            value={socket ? SOCKET : grpc ? GRPC : draft.method}
            onChange={(e) =>
              updateDraft(
                e.target.value === SOCKET
                  ? { kind: "websocket", method: "GET" }
                  : e.target.value === GRPC
                    ? {
                        kind: "grpc",
                        method: "POST",
                        grpc: draft.grpc ?? {
                          protoFile: "",
                          service: "",
                          method: "",
                          methodType: "unary",
                        },
                      }
                    : {
                        kind: undefined,
                        method: e.target.value as HttpMethod,
                      },
              )
            }
            aria-label="HTTP method"
            className={cn(
              "w-28 shrink-0 rounded-l-md border-r border-line-strong bg-panel px-2.5 font-mono text-sm font-semibold outline-none @max-lg:w-24",
              methodBadge(draft).color,
            )}
          >
            {HTTP_METHODS.map((m) => (
              <option key={m} value={m} className={METHOD_COLORS[m]}>
                {m}
              </option>
            ))}
            <option value={SOCKET} className="text-indigo-600">
              WebSocket
            </option>
            <option value={GRPC} className="text-cyan-600">
              gRPC
            </option>
          </select>
          <VariableInput
            value={draft.url}
            onChange={setUrl}
            variables={vars}
            placeholder="Enter a URL, e.g. {{baseUrl}}/users"
            aria-label="Request URL"
          />
        </div>
        {live ? (
          <button
            type="submit"
            disabled={!draft.url.trim()}
            className={cn(
              "flex w-28 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium disabled:opacity-60",
              connected
                ? "border border-line-strong hover:bg-hover"
                : "bg-brand-600 text-white hover:bg-brand-700",
            )}
          >
            {socketStatus === "connecting" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plug className="h-4 w-4" />
            )}
            {connected
              ? grpc
                ? "Cancel"
                : "Disconnect"
              : grpc
                ? "Start"
                : "Connect"}
          </button>
        ) : sending ? (
          // Keyed: were the element reused for Send, a cancel that finishes
          // at once would turn this click into a submit and send again.
          <button
            key="cancel"
            type="button"
            onClick={cancelSend}
            title="Stop waiting for this request"
            className="group flex w-[5.75rem] shrink-0 items-center justify-center gap-1.5 rounded-md border border-line-strong px-4 text-sm font-medium hover:bg-hover"
          >
            <Loader2 className="h-4 w-4 animate-spin group-hover:hidden" />
            <Square className="hidden h-3.5 w-3.5 fill-current group-hover:block" />
            Cancel
          </button>
        ) : (
          <button
            key="send"
            type="submit"
            disabled={!draft.url.trim()}
            title={shortcutTitle("Send", "send", shortcuts)}
            className="flex w-[5.75rem] shrink-0 items-center justify-center gap-1.5 rounded-md bg-brand-600 px-4 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            <Send className="h-4 w-4" />
            Send
          </button>
        )}
        <button
          type="button"
          onClick={save}
          title={shortcutTitle(
            isSaved ? "Save" : "Save to a collection",
            "save",
            shortcuts,
          )}
          className="flex items-center gap-1.5 rounded-md border border-line-strong px-3 text-sm hover:bg-hover"
        >
          {savedFlash ? (
            <Check className="h-4 w-4 text-emerald-500" />
          ) : (
            <Save className="h-4 w-4" />
          )}
          <span className="@max-xl:sr-only">
            {savedFlash ? "Saved" : "Save"}
          </span>
        </button>
        {!socket && !grpc && (
          <button
            type="button"
            onClick={() => setCodeOpen((o) => !o)}
            aria-pressed={codeOpen}
            title="Generate code"
            className={cn(
              "flex items-center gap-1.5 rounded-md border px-3 text-sm hover:bg-hover",
              codeOpen
                ? "border-brand-500/60 bg-brand-500/10 text-brand-700 dark:text-brand-300"
                : "border-line-strong",
            )}
          >
            <Code2 className="h-4 w-4" />
            <span className="@max-xl:sr-only">Code</span>
          </button>
        )}
      </form>
      {saving && <SaveDialog open onClose={() => setSaving(false)} />}
      <UnsavedChangesDialog />
      <CodeDrawer
        open={codeOpen && !socket && !grpc}
        onClose={() => setCodeOpen(false)}
      />

      <div
        role="tablist"
        aria-label="Request options"
        className="flex flex-wrap gap-x-4 border-b border-line px-3 text-sm"
      >
        {TABS.filter((t) => !hidden.includes(t)).map((t) => {
          const b = badge(t);
          return (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cn(
                "-mb-px flex items-center gap-1 py-2",
                tab === t
                  ? "border-b-2 border-brand-500 font-medium text-fg"
                  : "text-muted hover:text-fg",
              )}
            >
              {grpc && t === "Headers" ? "Metadata" : t}
              {b !== null && (
                <span
                  className={cn(
                    "tabular text-[11px] font-medium",
                    typeof b === "number"
                      ? "rounded-full bg-hover px-1.5 text-muted"
                      : "text-brand-500",
                  )}
                >
                  {b}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        aria-label={tab}
        className="min-h-0 flex-1 overflow-auto p-3"
      >
        {tab === "Params" && (
          <KeyValueEditor
            variables={vars}
            label="Query parameters"
            rows={draft.params}
            onChange={setParams}
          />
        )}
        {tab === "Auth" && <AuthEditor />}
        {tab === "Headers" && (
          <KeyValueEditor
            variables={vars}
            label={grpc ? "Metadata" : "Headers"}
            rows={draft.headers}
            onChange={(headers) => updateDraft({ headers })}
            keyPlaceholder="Header"
            keySuggestions={COMMON_HEADERS}
            valueSuggestions={headerValueSuggestions}
          />
        )}
        {tab === "Body" && <BodyEditor />}
        {tab === "Message" &&
          (grpc ? (
            <GrpcEditor variables={vars} />
          ) : (
            <MessageEditor variables={vars} />
          ))}
        {tab === "Variables" && (
          <div className="flex flex-col gap-2">
            <KeyValueEditor
              secrets
              label="Request variables"
              keyPlaceholder="Variable"
              valuePlaceholder="Value"
              rows={draft.variables ?? []}
              onChange={(variables) =>
                updateDraft({
                  variables: variables.length ? variables : undefined,
                })
              }
            />
            <p className="text-xs text-muted">
              For this request alone. These override globals, the collection,
              the environment and folders.
            </p>
            {!socket && (
              <CapturesEditor
                key={draft.id}
                rows={draft.captures ?? []}
                onChange={(captures) =>
                  updateDraft({
                    captures: captures.length ? captures : undefined,
                  })
                }
              />
            )}
          </div>
        )}
        {tab === "Assertions" && (
          <AssertionsEditor
            rows={draft.assertions ?? []}
            onChange={(assertions) => updateDraft({ assertions })}
            variables={vars}
          />
        )}
        {tab === "Scripts" && (
          <ScriptsEditor
            key={draft.id}
            scripts={draft.scripts ?? {}}
            onChange={(scripts) =>
              // Kept as typed; only a request with no code at all has none.
              updateDraft({
                scripts: scripts.pre || scripts.post ? scripts : undefined,
              })
            }
          />
        )}
        {tab === "Docs" && (
          <DocsEditor
            key={draft.id}
            value={draft.docs ?? ""}
            onChange={(docs) => updateDraft({ docs: docs || undefined })}
          />
        )}
        {tab === "Settings" && (
          <div className="flex max-w-xl flex-col gap-1 text-sm">
            {!grpc && (
              <>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.followRedirects !== false}
                    onChange={(e) =>
                      updateDraft({
                        followRedirects: e.target.checked ? undefined : false,
                      })
                    }
                    className="accent-brand-500"
                  />
                  Follow redirects
                </label>
                <p className="pl-6 text-xs text-muted">
                  When off, a 3xx response is shown as is, with its Location and
                  cookies. When on, cookies set along the way are still listed.
                </p>
                <label className="mt-4 flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={draft.sendCookies !== false}
                    onChange={(e) =>
                      updateDraft({
                        sendCookies: e.target.checked ? undefined : false,
                      })
                    }
                    className="accent-brand-500"
                  />
                  Send cookies from the cookie jar
                </label>
                <p className="pl-6 text-xs text-muted">
                  Cookies that earlier responses set for this domain and path
                  are added as a Cookie header, unless this request sets its
                  own. Cookies this response sets are always kept.
                </p>
              </>
            )}
            <label className="mt-4 flex items-center gap-2">
              <input
                type="checkbox"
                checked={!!draft.skipTlsVerify}
                onChange={(e) =>
                  updateDraft({
                    skipTlsVerify: e.target.checked || undefined,
                  })
                }
                className="accent-brand-500"
              />
              Skip the certificate check (insecure)
            </label>
            <p className="pl-6 text-xs text-amber-600 dark:text-amber-400">
              Accepts any certificate from this request&apos;s server, so
              someone in between could read or change what is sent, credentials
              included. Only for servers you trust, such as one on your own
              machine. A custom CA in Network settings is the safer way.
            </p>
            <label className="mt-4 flex items-center gap-2">
              <span className="w-56">Timeout for this request (ms)</span>
              <input
                type="number"
                min={1}
                max={MAX_TIMEOUT_MS}
                step={1000}
                value={draft.timeoutMs ?? ""}
                placeholder={`Default (${defaultTimeoutMs})`}
                onChange={(e) =>
                  updateDraft({
                    timeoutMs: clampTimeout(
                      e.target.value === ""
                        ? undefined
                        : Number(e.target.value),
                    ),
                  })
                }
                className="w-40 rounded-md border border-line-strong bg-panel px-2 py-1 font-mono text-sm outline-none focus:border-brand-500"
              />
            </label>
            <label className="mt-2 flex items-center gap-2">
              <span className="w-56">Default for all requests (ms)</span>
              <input
                type="number"
                min={1}
                max={MAX_TIMEOUT_MS}
                step={1000}
                // Saved when you leave the field, so it can be cleared to retype.
                key={defaultTimeoutMs}
                defaultValue={defaultTimeoutMs}
                onBlur={(e) => setDefaultTimeoutMs(Number(e.target.value))}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                className="w-40 rounded-md border border-line-strong bg-panel px-2 py-1 font-mono text-sm outline-none focus:border-brand-500"
              />
            </label>
            <p className="text-xs text-muted">
              Up to {MAX_TIMEOUT_MS / 1000} s. Leave this request&apos;s timeout
              empty to use the default. You can also cancel a request while
              it&apos;s running.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
