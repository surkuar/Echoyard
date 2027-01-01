"use client";

import EmptyState from "@/components/ui/EmptyState";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CircleCheck,
  CircleX,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Copy,
  CornerDownRight,
  Download,
  Filter,
  GitCompareArrows,
  HardDrive,
  History,
  Loader2,
  Search,
  Send,
  Server,
  Variable,
  BookmarkPlus,
} from "lucide-react";
import { beautifyXml, reindentJson, prettyJson } from "@/lib/format";
import {
  containerPaths,
  matchingPaths,
  parseJson,
  type Json,
} from "@/lib/jsonTree";
import { queryJson, stringifyJson } from "@/lib/jsonPath";
import { recallFilter, rememberFilter } from "@/lib/filterMemory";
import type {
  ProxyResponse,
  RawLanguage,
  ScriptLog,
  TestResult,
} from "@/lib/types";
import { cn, formatBytes, statusColor } from "@/lib/utils";
import {
  CURRENT_RESPONSE,
  selectActiveEnvironment,
  selectSending,
  useAppStore,
} from "@/store/useAppStore";
import SocketLog from "./SocketLog";
import { isStreaming } from "@/lib/grpc/request";
import CodeEditor from "@/components/ui/CodeEditor";
import JsonTree from "./JsonTree";
import AddAssertionDialog from "./AddAssertionDialog";
import {
  responseAssertionPick,
  type AssertionPick,
} from "@/lib/responseAssertion";
import SetVariableDialog, { type PickedValue } from "./SetVariableDialog";
import SaveExampleDialog from "./SaveExampleDialog";
import EventLog from "./EventLog";
import { bodyTarget, variableText } from "@/lib/captures";
import MockRouteDialog, {
  type MockRouteTarget,
} from "@/components/mocks/MockRouteDialog";
import { normalizePath } from "@/lib/mock";
import { LARGE_RESPONSE_BYTES } from "@/lib/timeout";
import { downloadBlob } from "@/lib/download";
import {
  previewKind,
  responseBlob,
  responseDataUrl,
  responseFilename,
  type PreviewKind,
} from "@/lib/responseFile";

const TABS = ["Body", "Headers", "Cookies", "Tests", "Console"] as const;
/** Trees with more objects and arrays than this start collapsed. */
const AUTO_COLLAPSE_NODES = 2000;
type Tab = (typeof TABS)[number];
type View = "pretty" | "raw" | "preview";

const tabClass = (active: boolean) =>
  cn(
    "-mb-px py-2",
    active
      ? "border-b-2 border-brand-500 font-medium"
      : "text-muted hover:text-fg",
  );

function languageOf(contentType: string): RawLanguage {
  const ct = contentType.toLowerCase();
  if (ct.includes("json")) return "json";
  if (ct.includes("xml") || ct.includes("html")) return "xml";
  return "text";
}

/** The response to the open request, or its WebSocket log. */
export default function ResponsePane() {
  const socket = useAppStore(
    (s) => s.draft.kind === "websocket" || isStreaming(s.draft),
  );
  return socket ? <SocketLog /> : <HttpResponse />;
}

function HttpResponse() {
  const result = useAppStore((s) => s.result);
  const sending = useAppStore(selectSending);
  const [tab, setTab] = useState<Tab>("Body");
  const [mockTarget, setMockTarget] = useState<MockRouteTarget | null>(null);
  const [picked, setPicked] = useState<PickedValue | null>(null);
  const [savingExample, setSavingExample] = useState(false);
  const [assertion, setAssertion] = useState<
    (AssertionPick & { tabId: string; draftId: string }) | null
  >(null);
  const onAssert = (picked: AssertionPick) => {
    const { activeTabId, draft } = useAppStore.getState();
    setAssertion({ ...picked, tabId: activeTabId, draftId: draft.id });
  };
  const pickAssertion = (target: string) => {
    if (!result?.ok) return;
    const picked = responseAssertionPick(result, target);
    if (picked) onAssert(picked);
  };

  if (!result) {
    return (
      <div className="flex h-full">
        {sending ? (
          <EmptyState icon={Loader2} title="Sending request…" />
        ) : (
          <EmptyState icon={Send} title="No response yet">
            Enter a URL and hit <strong className="text-fg-soft">Send</strong>.
            The status, headers, cookies and body will show up here.
          </EmptyState>
        )}
      </div>
    );
  }

  if (!result.ok) {
    return (
      <div className="flex h-full flex-col">
        {result.savedAt && <SavedNotice savedAt={result.savedAt} />}
        <div className="flex min-h-0 flex-1">
          <EmptyState
            icon={AlertTriangle}
            title="Request failed"
            tone="danger"
            className="max-w-xl"
          >
            {result.error}
          </EmptyState>
        </div>
        {result.logs && (
          <div className="max-h-1/2 min-h-0 border-t border-line">
            <ConsoleView logs={result.logs} />
          </div>
        )}
      </div>
    );
  }

  const tests = result.tests?.length ? result.tests : undefined;
  const passed = tests?.filter((t) => t.passed).length ?? 0;
  // A tab this response has nothing for gives way to its body.
  const has = (t: Tab) =>
    t === "Tests"
      ? !!tests
      : t === "Console"
        ? !!result.logs
        : t !== "Cookies" || !result.grpc;
  const view: Tab = has(tab) ? tab : "Body";

  return (
    <div
      className={cn(
        "flex h-full flex-col",
        // An open stream is this response, not an old one.
        sending && !(result.stream && !result.stream.ended) && "opacity-60",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-b border-line px-3">
        <div
          className="flex gap-4 text-sm"
          role="tablist"
          aria-label="Response"
        >
          {TABS.filter(has).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={view === t}
              onClick={() => setTab(t)}
              className={tabClass(view === t)}
            >
              {t}
              {t === "Headers" && ` (${result.headers.length})`}
              {t === "Cookies" &&
                result.cookies.length > 0 &&
                ` (${result.cookies.length})`}
              {t === "Tests" && tests && (
                <span
                  className={cn(
                    "tabular ml-1 font-semibold",
                    passed === tests.length
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400",
                  )}
                >
                  {passed}/{tests.length}
                </span>
              )}
            </button>
          ))}
        </div>
        <div
          className="flex flex-wrap items-center gap-3 py-1 text-xs"
          aria-label="Response status"
        >
          {result.mock && (
            <span
              className="flex items-center gap-1 rounded-full bg-violet-500/15 px-2.5 py-0.5 font-medium text-violet-700 ring-1 ring-violet-500/30 ring-inset dark:text-violet-300"
              title={
                result.mock.route
                  ? `Answered by the route "${result.mock.route}" of the mock server "${result.mock.server}"`
                  : `No route of the mock server "${result.mock.server}" matched`
              }
            >
              <Server className="h-3.5 w-3.5" />
              Mocked
            </span>
          )}
          {result.insecure && (
            <span
              className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-medium text-amber-700 ring-1 ring-amber-500/30 ring-inset dark:text-amber-300"
              title="Skip the certificate check is on in this request's Settings tab"
            >
              Certificate not checked
            </span>
          )}
          {result.redirects && (
            <span
              className="flex items-center gap-1 text-muted"
              title={result.redirects
                .map((r) => `${r.status} ${r.url} → ${r.location}`)
                .join("\n")}
            >
              <CornerDownRight className="h-3.5 w-3.5" />
              {result.redirects.length}{" "}
              {result.redirects.length === 1 ? "redirect" : "redirects"}
            </span>
          )}
          <span
            className={cn(
              "tabular rounded-full px-2.5 py-0.5 font-semibold ring-1 ring-inset",
              // A gRPC code of 0 is success, any other a failure.
              statusColor(
                result.grpc ? (result.status ? 500 : 200) : result.status,
              ),
            )}
          >
            {result.status} {result.statusText}
          </span>
          <button
            type="button"
            aria-label="Add status assertion"
            title="Add assertion…"
            onClick={() => pickAssertion("res.status")}
            className="rounded p-0.5 text-subtle hover:bg-hover hover:text-brand-600"
          >
            <CircleCheck className="h-3.5 w-3.5" />
          </button>
          <ResponseTime result={result} />
          <span
            className="tabular flex items-center gap-1 text-muted"
            title="Response size"
          >
            <HardDrive className="h-3.5 w-3.5" />
            {formatBytes(result.sizeBytes)}
          </span>
          <button
            onClick={() => useAppStore.getState().compareWith(CURRENT_RESPONSE)}
            className="flex items-center gap-1 rounded border border-line-strong px-1.5 py-0.5 text-fg-soft hover:bg-hover"
            title="Compare this response with another one"
          >
            <GitCompareArrows className="h-3.5 w-3.5" />
            Compare with…
          </button>
          {result.bodyEncoding === "utf8" &&
            !result.grpc &&
            result.example === undefined && (
              <button
                onClick={() => setSavingExample(true)}
                className="flex items-center gap-1 rounded border border-line-strong px-1.5 py-0.5 text-fg-soft hover:bg-hover"
                title="Keep this response with the request"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                Save as example
              </button>
            )}
          {!result.mock && result.bodyEncoding === "utf8" && (
            <button
              hidden={result.grpc}
              onClick={() => setMockTarget(mockFromResponse(result))}
              className="flex items-center gap-1 rounded border border-line-strong px-1.5 py-0.5 text-fg-soft hover:bg-hover"
              title="Create a mock route that returns this response"
            >
              <Server className="h-3.5 w-3.5" />
              Mock
            </button>
          )}
        </div>
      </div>
      {result.example !== undefined && (
        <p
          role="status"
          className="border-b border-line bg-sunken px-3 py-1 text-xs text-muted"
        >
          Saved example “{result.example}”, not a new response.
        </p>
      )}
      {savingExample && (
        <SaveExampleDialog
          suggested={`${result.status} ${result.statusText}`.trim()}
          onClose={() => setSavingExample(false)}
        />
      )}
      {result.savedAt && (
        <SavedNotice savedAt={result.savedAt} cut={result.cutForHistory} />
      )}
      <MockRouteDialog
        target={mockTarget}
        onClose={() => setMockTarget(null)}
      />

      <div className="min-h-0 flex-1 overflow-hidden">
        {view === "Body" && result.stream && <EventLog result={result} />}
        {view === "Body" && !result.stream && (
          // Reset search/collapse state for each new response.
          <BodyView
            key={`${result.url}|${result.timeMs}|${result.sizeBytes}`}
            result={result}
            onPick={setPicked}
            onAssert={onAssert}
          />
        )}
        {tab === "Headers" && (
          <div className="h-full overflow-auto">
            <table className="w-full text-xs">
              <tbody>
                {result.headers.map(([k, v], i) => (
                  <tr key={i} className="border-b border-line-faint">
                    <td className="w-1/3 px-3 py-1.5 font-mono font-medium">
                      {k}
                    </td>
                    <td className="px-3 py-1.5 font-mono break-all text-muted">
                      {v}
                    </td>
                    <td className="w-16 px-2 text-right">
                      <button
                        type="button"
                        aria-label={`Add assertion for header ${k}`}
                        title="Add assertion…"
                        onClick={() =>
                          pickAssertion(`res.headers.${k.toLowerCase()}`)
                        }
                        className="rounded p-0.5 text-subtle hover:bg-hover hover:text-brand-600"
                      >
                        <CircleCheck className="h-3.5 w-3.5" />
                      </button>
                      <PickButton
                        label={`Set header ${k} as variable`}
                        onClick={() =>
                          setPicked({
                            target: `res.headers.${k.toLowerCase()}`,
                            // As the target reads it: repeats joined.
                            value: result.headers
                              .filter(
                                ([n]) => n.toLowerCase() === k.toLowerCase(),
                              )
                              .map(([, x]) => x)
                              .join(", "),
                            name: k.toLowerCase(),
                          })
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {result.redirects && <RedirectChain result={result} />}
          </div>
        )}
        {tab === "Cookies" && (
          <CookiesView result={result} onPick={setPicked} />
        )}
        {view === "Tests" && tests && <TestsView tests={tests} />}
        {view === "Console" && result.logs && (
          <ConsoleView logs={result.logs} />
        )}
      </div>
      {assertion && (
        <AddAssertionDialog
          picked={assertion}
          tabId={assertion.tabId}
          draftId={assertion.draftId}
          onClose={() => setAssertion(null)}
        />
      )}
      {picked && (
        <SetVariableDialog picked={picked} onClose={() => setPicked(null)} />
      )}
    </div>
  );
}

const PHASES = [
  ["dnsMs", "DNS lookup", "bg-sky-500"],
  ["connectMs", "TCP connect", "bg-emerald-500"],
  ["tlsMs", "TLS handshake", "bg-violet-500"],
  ["waitMs", "Waiting (TTFB)", "bg-amber-500"],
  ["downloadMs", "Download", "bg-brand-500"],
] as const;

/** The total time; hovering or focusing it shows where it went (#94). */
function ResponseTime({ result }: { result: ProxyResponse }) {
  const t = result.timings;
  // Each bar starts where the one before it ended.
  const total = t
    ? Math.max(
        1,
        PHASES.reduce((sum, [key]) => sum + t[key], 0),
      )
    : 1;
  return (
    <span
      className="group tabular relative flex items-center gap-1 text-muted"
      tabIndex={t ? 0 : undefined}
      title={t ? undefined : "Response time"}
      aria-describedby={t ? "response-timings" : undefined}
    >
      <Clock className="h-3.5 w-3.5" />
      {result.timeMs} ms
      {t && (
        <span
          id="response-timings"
          role="tooltip"
          className="invisible absolute top-full right-0 z-30 mt-1 w-72 rounded-md border border-line bg-raised p-2.5 text-xs text-fg-soft shadow-float group-hover:visible group-focus:visible"
        >
          {PHASES.map(([key, label, color], i) => {
            const before = PHASES.slice(0, i).reduce(
              (sum, [k]) => sum + t[k],
              0,
            );
            return (
              <span key={key} className="flex items-center gap-2 py-0.5">
                <span className="w-24 shrink-0">{label}</span>
                <span className="relative h-2 flex-1 rounded-sm bg-hover">
                  <span
                    className={cn("absolute inset-y-0 rounded-sm", color)}
                    style={{
                      left: `${(before / total) * 100}%`,
                      width: `${(t[key] / total) * 100}%`,
                    }}
                  />
                </span>
                <span className="w-14 shrink-0 text-right">{t[key]} ms</span>
              </span>
            );
          })}
        </span>
      )}
    </span>
  );
}

/** A new mock route prefilled from the open request and this response. */
/** Says that this is an old response from History, not a new one. */
function SavedNotice({ savedAt, cut }: { savedAt: string; cut?: boolean }) {
  return (
    <p
      role="status"
      className="flex items-center gap-1.5 border-b border-line-faint bg-hover px-3 py-1.5 text-xs text-muted"
    >
      <History className="h-3.5 w-3.5 shrink-0" />
      <span>
        Saved response from {new Date(savedAt).toLocaleString()}. Send to get a
        new one.
        {cut && " The body was too large to keep in full."}
      </span>
    </p>
  );
}

function mockFromResponse(result: ProxyResponse): MockRouteTarget {
  const state = useAppStore.getState();
  const request = state.resolvedRequest();
  let path = "/";
  try {
    path = normalizePath(new URL(request.url).pathname);
  } catch {
    // keep "/"
  }
  const language = languageOf(result.contentType);
  const envServer = selectActiveEnvironment(state)?.mock?.serverId;
  const serverId =
    state.mockServers.find((s) => s.id === envServer)?.id ??
    state.mockServers[0]?.id;
  return {
    kind: "create",
    serverId,
    route: {
      name: state.draft.name === "Untitled request" ? "" : state.draft.name,
      method: request.method,
      path,
      status:
        result.status >= 200 && result.status <= 599 ? result.status : 200,
      body: language === "json" ? prettyJson(result.body) : result.body,
      bodyLanguage: language,
      headers: result.contentType
        ? [
            {
              id: crypto.randomUUID(),
              key: "Content-Type",
              value: result.contentType,
              enabled: true,
            },
          ]
        : [],
    },
  };
}

function BodyView({
  result,
  onPick,
  onAssert,
}: {
  result: ProxyResponse;
  onPick: (picked: PickedValue) => void;
  onAssert: (picked: AssertionPick) => void;
}) {
  const large = !!result.truncated || result.sizeBytes > LARGE_RESPONSE_BYTES;
  // Large bodies open in Raw: CodeMirror only draws what's on screen, while
  // parsing and drawing a tree of a big document can freeze the tab.
  const [view, setView] = useState<View>(large ? "raw" : "pretty");
  const [search, setSearch] = useState("");
  const [copied, setCopied] = useState(false);
  // null until the user expands or collapses something: then the default.
  const [collapsedByUser, setCollapsed] = useState<Set<string> | null>(null);

  const requestId = useAppStore((s) => s.draft.savedId ?? s.draft.id);
  const [filter, setFilter] = useState(() => recallFilter(requestId));
  const [resultCopied, setResultCopied] = useState(false);

  const binary = result.bodyEncoding === "base64";
  const language = languageOf(result.contentType);
  const preview = previewKind(result.contentType);
  const views: View[] = binary
    ? []
    : preview
      ? ["pretty", "raw", "preview"]
      : ["pretty", "raw"];

  // Parse and format only once the Pretty view is wanted.
  const wantPretty = view === "pretty";
  const json = useMemo<{ ok: true; data: Json } | { ok: false }>(() => {
    if (binary || !wantPretty) return { ok: false };
    try {
      return { ok: true, data: parseJson(result.body) };
    } catch {
      return { ok: false };
    }
  }, [result.body, binary, wantPretty]);

  // What the JSONPath filter picks out, or why it can't.
  const filtered = useMemo<{ data?: Json[]; error?: string }>(() => {
    const path = filter.trim();
    if (!json.ok || !path) return {};
    try {
      return { data: queryJson(json.data, path) };
    } catch (err) {
      return { error: (err as Error).message };
    }
  }, [json, filter]);
  /** The document the tree shows: the filter's matches, when it has any. */
  const shownData: Json = json.ok ? (filtered.data ?? json.data) : null;

  const changeFilter = (value: string) => {
    setFilter(value);
    setCollapsed(null);
    rememberFilter(requestId, value);
  };

  // A big tree starts with everything below the top level collapsed.
  const defaultCollapsed = useMemo(() => {
    if (!json.ok) return new Set<string>();
    const paths = containerPaths(shownData);
    return paths.length > AUTO_COLLAPSE_NODES
      ? new Set(paths.filter((p) => p !== "$"))
      : new Set<string>();
  }, [json, shownData]);
  const collapsed = collapsedByUser ?? defaultCollapsed;

  const pretty = useMemo(() => {
    if (!wantPretty || json.ok) return "";
    if (language === "xml") {
      const x = beautifyXml(result.body);
      return x.ok ? x.text : result.body;
    }
    return result.body;
  }, [wantPretty, json, language, result.body]);

  const matchCount = useMemo(
    () => (json.ok && search ? matchingPaths(shownData, search).count : 0),
    [json, shownData, search],
  );

  const iconButton = "rounded p-1 text-muted hover:bg-hover hover:text-fg";
  const saveButton = (
    <button
      onClick={() =>
        downloadBlob(responseFilename(result), responseBlob(result))
      }
      className={iconButton}
      aria-label="Save response to a file"
      title={`Save as ${responseFilename(result)}`}
    >
      <Download className="h-4 w-4" />
    </button>
  );

  if (binary) {
    return (
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b border-line-faint px-3 py-1.5">
          <span className="flex-1 truncate text-xs text-muted">
            {result.contentType || "Unknown type"},{" "}
            {formatBytes(result.sizeBytes)}
          </span>
          {saveButton}
        </div>
        {result.truncated && <LargeNotice result={result} view="raw" />}
        <div className="min-h-0 flex-1 overflow-auto">
          {preview && preview !== "html" ? (
            <BodyPreview result={result} kind={preview} />
          ) : (
            <p className="p-4 text-sm text-muted">
              This binary response can&apos;t be shown as text. Save it to open
              it in another app.
            </p>
          )}
        </div>
      </div>
    );
  }

  const copy = async () => {
    await navigator.clipboard.writeText(
      // Re-indent the original text so numbers show exactly as sent.
      view === "raw"
        ? result.body
        : json.ok
          ? reindentJson(result.body)
          : pretty,
    );
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const toggle = (path: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev ?? defaultCollapsed);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const showTree = view === "pretty" && json.ok;

  const copyResult = async () => {
    await navigator.clipboard.writeText(stringifyJson(filtered.data!));
    setResultCopied(true);
    setTimeout(() => setResultCopied(false), 1500);
  };

  return (
    <div className="flex h-full flex-col">
      {showTree && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line-faint px-3 py-1.5 text-xs">
          <label className="flex min-w-48 flex-1 items-center gap-1.5 rounded-md border border-line px-2 py-0.5 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/20">
            <Filter className="h-3.5 w-3.5 shrink-0 text-subtle" />
            <input
              value={filter}
              onChange={(e) => changeFilter(e.target.value)}
              placeholder="Filter with JSONPath, e.g. $.items[?(@.active)].id"
              aria-label="Filter response with JSONPath"
              aria-invalid={!!filtered.error}
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent font-mono outline-none"
            />
          </label>
          {filtered.error && (
            <span role="alert" className="text-rose-600 dark:text-rose-400">
              {filtered.error}
            </span>
          )}
          {filtered.data && (
            <>
              <span className="text-muted" aria-live="polite">
                {filtered.data.length}{" "}
                {filtered.data.length === 1 ? "result" : "results"}
              </span>
              <button
                onClick={copyResult}
                className="rounded border border-line-strong px-1.5 py-0.5 text-fg-soft hover:bg-hover"
              >
                {resultCopied ? "Copied" : "Copy result"}
              </button>
            </>
          )}
        </div>
      )}
      <div className="flex items-center gap-2 border-b border-line-faint px-3 py-1.5">
        <div className="flex rounded-md bg-hover p-0.5 text-xs">
          {views.map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              aria-pressed={view === v}
              className={cn(
                "rounded px-2 py-0.5 capitalize",
                view === v
                  ? "bg-thumb font-medium text-fg shadow-sm"
                  : "text-muted hover:text-fg",
              )}
            >
              {v}
            </button>
          ))}
        </div>

        {showTree && (
          <>
            <label className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-line px-2 py-0.5 text-xs focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/20">
              <Search className="h-3.5 w-3.5 shrink-0 text-subtle" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search keys and values"
                aria-label="Search response"
                className="min-w-0 flex-1 bg-transparent outline-none"
              />
              {search && (
                <span className="shrink-0 text-muted" aria-live="polite">
                  {matchCount} {matchCount === 1 ? "match" : "matches"}
                </span>
              )}
            </label>
            <button
              onClick={() => setCollapsed(new Set())}
              className={iconButton}
              aria-label="Expand all"
              title="Expand all"
            >
              <ChevronsUpDown className="h-4 w-4" />
            </button>
            <button
              onClick={() =>
                setCollapsed(
                  new Set(containerPaths(shownData).filter((p) => p !== "$")),
                )
              }
              className={iconButton}
              aria-label="Collapse all"
              title="Collapse all"
            >
              <ChevronsDownUp className="h-4 w-4" />
            </button>
          </>
        )}
        {!showTree && (
          <span className="flex-1 text-xs text-muted">
            {view === "preview"
              ? preview === "html"
                ? "Scripts don't run in the preview"
                : ""
              : "Press Ctrl/⌘+F inside the body to search"}
          </span>
        )}

        <button
          onClick={copy}
          className={iconButton}
          aria-label="Copy response body"
          title="Copy"
        >
          {copied ? (
            <Check className="h-4 w-4 text-emerald-500" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
        </button>
        {saveButton}
      </div>

      {large && <LargeNotice result={result} view={view} />}
      <div className="min-h-0 flex-1 overflow-auto">
        {view === "preview" && preview ? (
          <BodyPreview result={result} kind={preview} />
        ) : showTree ? (
          <div className="p-3">
            <JsonTree
              data={shownData}
              search={search}
              collapsed={collapsed}
              onToggle={toggle}
              onAssert={shownData === json.data ? onAssert : undefined}
              // A filtered view's paths aren't the body's.
              onPick={
                shownData === json.data
                  ? (keys, value) =>
                      onPick({
                        target: bodyTarget(keys),
                        value: variableText(value),
                        name: String(
                          keys.findLast((k) => typeof k === "string") ??
                            "value",
                        ),
                      })
                  : undefined
              }
            />
          </div>
        ) : (
          <CodeEditor
            value={view === "raw" ? result.body : pretty}
            language={view === "raw" ? "text" : language}
            readOnly
            aria-label="Response body"
          />
        )}
      </div>
    </div>
  );
}

/** Says why a big body opened in Raw, or that it was cut at the limit. */
function LargeNotice({ result, view }: { result: ProxyResponse; view: View }) {
  const t = result.truncated;
  return (
    <p
      role="status"
      className="flex items-start gap-1.5 border-b border-line-faint bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300"
    >
      <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
      <span>
        {t ? (
          <>
            Only the first {formatBytes(t.limitBytes)}
            {t.contentLength ? ` of ${formatBytes(t.contentLength)}` : ""} was
            received, the proxy&apos;s limit (set ECHOYARD_MAX_RESPONSE_MB to
            change it). Save keeps only this part.
          </>
        ) : (
          <>Large response ({formatBytes(result.sizeBytes)}).</>
        )}{" "}
        {view === "raw" &&
          "It opened in Raw; Pretty can be slow for a body this size."}
      </span>
    </p>
  );
}

/**
 * Shows an image, PDF, audio or video body from a data: URL, or HTML in a
 * sandboxed frame with scripts off. HTML is never loaded from a blob: URL,
 * since that would run it on Echoyard's own origin.
 */
function BodyPreview({
  result,
  kind,
}: {
  result: ProxyResponse;
  kind: PreviewKind;
}) {
  if (kind === "html") {
    // HTML is always text (see isTextual in the proxy), so body is UTF-8.
    return (
      <iframe
        title="HTML preview"
        sandbox=""
        srcDoc={result.body}
        className="h-full w-full bg-white"
      />
    );
  }
  const url = responseDataUrl(result);
  switch (kind) {
    case "image":
      return (
        <div className="flex min-h-full items-center justify-center p-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL */}
          <img
            src={url}
            alt="Response image"
            className="max-h-full max-w-full bg-[repeating-conic-gradient(var(--color-line)_0_25%,transparent_0_50%)] bg-[length:16px_16px] object-contain"
          />
        </div>
      );
    case "pdf":
      return <iframe title="PDF preview" src={url} className="h-full w-full" />;
    case "audio":
      return (
        <div className="p-4">
          <audio controls src={url} className="w-full" />
        </div>
      );
    case "video":
      return (
        <div className="flex h-full items-center justify-center p-4">
          <video controls src={url} className="max-h-full max-w-full" />
        </div>
      );
  }
}

function RedirectChain({ result }: { result: ProxyResponse }) {
  return (
    <div className="px-3 py-2 text-xs" aria-label="Redirects">
      <p className="mb-1 font-medium text-muted">Redirects followed</p>
      <ol className="flex flex-col gap-1 font-mono">
        {result.redirects?.map((r, i) => (
          <li key={i} className="break-all">
            <span
              className={cn(
                "mr-2 rounded px-1.5 py-0.5 font-semibold",
                statusColor(r.status),
              )}
            >
              {r.status}
            </span>
            {r.url} → {r.location}
            {r.cookies.length > 0 &&
              ` (set ${r.cookies.map((c) => c.name).join(", ")})`}
          </li>
        ))}
      </ol>
    </div>
  );
}

function PickButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title="Set as variable…"
      className="rounded p-0.5 text-subtle hover:bg-hover hover:text-brand-600"
    >
      <Variable className="h-3.5 w-3.5" />
    </button>
  );
}

function CookiesView({
  result,
  onPick,
}: {
  result: ProxyResponse;
  onPick: (picked: PickedValue) => void;
}) {
  const openCookies = useAppStore((s) => s.openCookieManager);
  const manage = (
    <button
      type="button"
      onClick={() => openCookies(true)}
      className="text-brand-600 underline-offset-2 hover:underline dark:text-brand-400"
    >
      Manage cookies
    </button>
  );
  if (result.cookies.length === 0) {
    return (
      <p className="p-4 text-sm text-muted">
        No cookies were set by this response. {manage}
      </p>
    );
  }
  return (
    <div className="h-full overflow-auto">
      <p className="px-3 pt-2 text-xs text-muted">
        Saved to the cookie jar and sent with later requests to the same domain.{" "}
        {manage}
      </p>
      <table className="w-full text-xs">
        <thead className="text-left text-muted">
          <tr>
            {[
              "Name",
              "Value",
              "Domain",
              "Path",
              "Expires",
              "HttpOnly",
              "Secure",
              "SameSite",
            ].map((h) => (
              <th key={h} className="px-3 py-1.5 font-medium">
                {h}
              </th>
            ))}
            <th className="w-8" aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {result.cookies.map((c, i) => (
            <tr key={i} className="border-t border-line-faint font-mono">
              <td className="px-3 py-1.5">{c.name}</td>
              <td className="px-3 py-1.5 break-all">{c.value}</td>
              <td className="px-3 py-1.5">{c.domain ?? ""}</td>
              <td className="px-3 py-1.5">{c.path ?? ""}</td>
              <td className="px-3 py-1.5">{c.expires ?? "Session"}</td>
              <td className="px-3 py-1.5">{c.httpOnly ? "✓" : ""}</td>
              <td className="px-3 py-1.5">{c.secure ? "✓" : ""}</td>
              <td className="px-3 py-1.5">{c.sameSite ?? ""}</td>
              <td className="px-2 py-1.5">
                <PickButton
                  label="Set cookie as variable"
                  onClick={() =>
                    onPick({
                      target: `res.cookies.${c.name}`,
                      value: c.value,
                      name: c.name,
                    })
                  }
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ConsoleView({ logs }: { logs: ScriptLog[] }) {
  return (
    <ul
      className="h-full overflow-auto font-mono text-xs"
      aria-label="Script console"
    >
      {logs.map((l, i) => (
        <li
          key={i}
          className={cn(
            "border-b border-line-faint px-3 py-1 break-all whitespace-pre-wrap",
            l.level === "error" && "text-rose-600 dark:text-rose-400",
            l.level === "warn" && "text-amber-700 dark:text-amber-400",
          )}
        >
          {l.text}
        </li>
      ))}
    </ul>
  );
}

function TestsView({ tests }: { tests: TestResult[] }) {
  return (
    <ul className="h-full overflow-auto text-xs" aria-label="Test results">
      {tests.map((t) => (
        <li
          key={t.id}
          className="flex items-start gap-2 border-b border-line-faint px-3 py-1.5"
        >
          {t.passed ? (
            <CircleCheck
              className="mt-px h-3.5 w-3.5 shrink-0 text-emerald-500"
              aria-label="Passed"
            />
          ) : (
            <CircleX
              className="mt-px h-3.5 w-3.5 shrink-0 text-rose-500"
              aria-label="Failed"
            />
          )}
          <span className="font-mono font-medium break-all">{t.name}</span>
          <span
            className={cn(
              "ml-auto shrink-0 pl-3 text-right break-all",
              t.passed ? "text-muted" : "text-rose-600 dark:text-rose-400",
            )}
          >
            {t.message}
          </span>
        </li>
      ))}
    </ul>
  );
}
