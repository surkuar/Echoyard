"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CircleCheck,
  CircleX,
  Download,
  GripVertical,
  Loader2,
  Play,
  Square,
  Upload,
  X,
} from "lucide-react";
import { downloadJson, downloadText } from "@/lib/download";
import {
  MAX_ITERATIONS,
  parseDataFile,
  reportFilename,
  runCollection,
  runItems,
  toJUnit,
  toJsonReport,
  type RunItem,
  type RunReport,
  type RunResult,
} from "@/lib/runner";
import { findNode } from "@/lib/tree";
import type { CollectionFolder } from "@/lib/types";
import { cn, formatBytes, METHOD_COLORS, statusColor } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

/** The collection runner (#49), for the folder picked with Run. */
export default function CollectionRunner() {
  const id = useAppStore((s) => s.runnerTargetId);
  const close = useAppStore((s) => s.openRunner);
  const collections = useAppStore((s) => s.collections);
  const node = id ? findNode(collections, id) : undefined;
  return node?.type === "folder" ? (
    <Runner key={node.id} folder={node} onClose={() => close(null)} />
  ) : null;
}

const field =
  "w-full rounded-md border border-line-strong bg-transparent px-2 py-1 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20";

type DataFile = { name: string; rows: Record<string, string>[] };

function Runner({
  folder,
  onClose,
}: {
  folder: CollectionFolder;
  onClose: () => void;
}) {
  const environments = useAppStore((s) => s.environments);
  const activeEnvironmentId = useAppStore((s) => s.activeEnvironmentId);
  const executeRequest = useAppStore((s) => s.executeRequest);
  const ref = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const dragged = useRef<number | null>(null);

  const [items, setItems] = useState<RunItem[]>(() => runItems(folder));
  const [environmentId, setEnvironmentId] = useState<string>(
    activeEnvironmentId ?? "",
  );
  const [iterations, setIterations] = useState(1);
  const [delayMs, setDelayMs] = useState(0);
  const [stopOnFailure, setStopOnFailure] = useState(false);
  const [keepHistory, setKeepHistory] = useState(false);
  const [data, setData] = useState<DataFile | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);

  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<RunResult[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [report, setReport] = useState<RunReport | null>(null);
  const [selected, setSelected] = useState<number | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => controller.current?.abort();
  }, []);

  const enabled = items.filter((i) => i.enabled).length;
  const envName =
    environments.find((e) => e.id === environmentId)?.name ?? null;

  const start = async () => {
    const abort = new AbortController();
    controller.current = abort;
    setRunning(true);
    setResults([]);
    setReport(null);
    setSelected(null);
    setProgress({ done: 0, total: 0 });
    const done = await runCollection({
      items,
      iterations,
      data: data?.rows,
      delayMs,
      stopOnFailure,
      signal: abort.signal,
      name: folder.name,
      environment: envName,
      send: (item, variables) =>
        executeRequest(
          { ...item.request, savedId: item.id },
          {
            environmentId: environmentId || null,
            variables,
            signal: abort.signal,
            addToHistory: keepHistory,
          },
        ),
      onResult: (result, n, total) => {
        setResults((r) => [...r, result]);
        setProgress({ done: n, total });
      },
    });
    setReport(done);
    setRunning(false);
    controller.current = null;
  };

  const shown = report?.results ?? results;
  const t = report?.totals;
  const detail = selected === null ? undefined : shown[selected];
  const iterationCount = data ? data.rows.length : iterations;

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={`Run ${folder.name}`}
      className="m-auto h-[min(48rem,90vh)] w-[min(76rem,96vw)] rounded-xl border border-line bg-raised p-0 text-fg shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="font-semibold">Run &ldquo;{folder.name}&rdquo;</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 hover:bg-hover"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          {/* Settings and request order */}
          <form
            aria-label="Run settings"
            className="flex w-80 shrink-0 flex-col gap-3 overflow-y-auto border-r border-line p-4 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              if (!running && enabled) void start();
            }}
          >
            <label className="flex flex-col gap-1">
              <span className="text-muted">Environment</span>
              <select
                value={environmentId}
                onChange={(e) => setEnvironmentId(e.target.value)}
                disabled={running}
                className={field}
              >
                <option value="">No environment</option>
                {environments.map((env) => (
                  <option key={env.id} value={env.id}>
                    {env.name || "Untitled"}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-muted">Iterations</span>
                <input
                  type="number"
                  min={1}
                  max={MAX_ITERATIONS}
                  value={iterationCount}
                  disabled={running || !!data}
                  onChange={(e) =>
                    setIterations(
                      Math.max(
                        1,
                        Math.min(MAX_ITERATIONS, Number(e.target.value) || 1),
                      ),
                    )
                  }
                  className={field}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-muted">Delay (ms)</span>
                <input
                  type="number"
                  min={0}
                  step={100}
                  value={delayMs}
                  disabled={running}
                  onChange={(e) =>
                    setDelayMs(Math.max(0, Number(e.target.value) || 0))
                  }
                  className={field}
                />
              </label>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-muted">Data file (CSV or JSON)</span>
              {data ? (
                <div className="flex items-center gap-2 rounded-md border border-line px-2 py-1 text-xs">
                  <span className="min-w-0 flex-1 truncate" title={data.name}>
                    {data.name}: {data.rows.length} row
                    {data.rows.length === 1 ? "" : "s"} (
                    {Object.keys(data.rows[0]).join(", ")})
                  </span>
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => setData(null)}
                    aria-label="Remove data file"
                    className="rounded p-0.5 hover:bg-hover"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <label className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-line-strong px-2 py-1.5 text-xs text-muted hover:bg-hover">
                  <Upload className="h-3.5 w-3.5" />
                  Choose a file
                  <input
                    type="file"
                    accept=".csv,.json,text/csv,application/json"
                    aria-label="Data file"
                    className="sr-only"
                    disabled={running}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      try {
                        const rows = parseDataFile(
                          await file.text(),
                          file.name,
                        );
                        setData({ name: file.name, rows });
                        setDataError(null);
                      } catch (err) {
                        setDataError((err as Error).message);
                      }
                    }}
                  />
                </label>
              )}
              {dataError && (
                <p role="alert" className="text-xs text-rose-600">
                  {dataError}
                </p>
              )}
              <p className="text-xs text-muted">
                One iteration per row. Its columns are {"{{variables}}"} that
                override the environment&apos;s.
              </p>
            </div>

            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={stopOnFailure}
                disabled={running}
                onChange={(e) => setStopOnFailure(e.target.checked)}
                className="accent-brand-500"
              />
              Stop on first failure
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={keepHistory}
                disabled={running}
                onChange={(e) => setKeepHistory(e.target.checked)}
                className="accent-brand-500"
              />
              Add the requests to History
            </label>

            <div className="flex min-h-0 flex-col gap-1">
              <div className="flex items-center justify-between">
                <span className="text-muted">
                  Requests ({enabled} of {items.length})
                </span>
                <span className="flex gap-2 text-xs">
                  {(["All", "None"] as const).map((label) => (
                    <button
                      key={label}
                      type="button"
                      disabled={running}
                      onClick={() =>
                        setItems(
                          items.map((i) => ({
                            ...i,
                            enabled: label === "All",
                          })),
                        )
                      }
                      className="text-brand-600 hover:underline dark:text-brand-400"
                    >
                      {label}
                    </button>
                  ))}
                </span>
              </div>
              <ol
                aria-label="Request order"
                className="rounded-md border border-line"
              >
                {items.length === 0 && (
                  <li className="p-2 text-xs text-muted">
                    There are no requests in here.
                  </li>
                )}
                {items.map((item, index) => (
                  <li
                    key={item.id}
                    draggable={!running}
                    onDragStart={() => (dragged.current = index)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const from = dragged.current;
                      dragged.current = null;
                      if (from === null || from === index) return;
                      const next = [...items];
                      const [moved] = next.splice(from, 1);
                      next.splice(index, 0, moved);
                      setItems(next);
                    }}
                    className="flex items-center gap-1.5 border-b border-line-faint px-1.5 py-1 text-xs last:border-b-0"
                  >
                    <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-subtle" />
                    <input
                      type="checkbox"
                      checked={item.enabled}
                      disabled={running}
                      aria-label={`Run ${item.request.name}`}
                      onChange={(e) =>
                        setItems(
                          items.map((x) =>
                            x.id === item.id
                              ? { ...x, enabled: e.target.checked }
                              : x,
                          ),
                        )
                      }
                      className="accent-brand-500"
                    />
                    <span
                      className={cn(
                        "w-9 shrink-0 font-mono text-[10px] font-semibold",
                        METHOD_COLORS[item.request.method],
                      )}
                    >
                      {item.request.method === "DELETE"
                        ? "DEL"
                        : item.request.method}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {item.path.length > 0 && (
                        <span className="text-muted">
                          {item.path.join(" / ")} /{" "}
                        </span>
                      )}
                      {item.request.name}
                    </span>
                  </li>
                ))}
              </ol>
            </div>

            <div className="sticky bottom-0 mt-auto bg-raised pt-2">
              {running ? (
                // Its own key, so a click that ends the run can't land on the
                // Run button that replaces it.
                <button
                  key="cancel"
                  type="button"
                  onClick={() => controller.current?.abort()}
                  className="flex w-full items-center justify-center gap-2 rounded-md border border-line-strong px-3 py-1.5 font-medium hover:bg-hover"
                >
                  <Square className="h-3.5 w-3.5" />
                  Cancel run
                </button>
              ) : (
                <button
                  key="run"
                  type="submit"
                  disabled={!enabled}
                  className="flex w-full items-center justify-center gap-2 rounded-md bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  Run {enabled} request{enabled === 1 ? "" : "s"}
                  {iterationCount > 1 ? ` × ${iterationCount}` : ""}
                </button>
              )}
            </div>
          </form>

          {/* Results */}
          <section
            aria-label="Run results"
            className="flex min-w-0 flex-1 flex-col"
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-2 text-sm">
              <span
                role="status"
                aria-label="Run summary"
                className="flex gap-4"
              >
                {running && (
                  <span className="flex items-center gap-1.5 text-muted">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Running {progress.done} of {progress.total || "…"}
                  </span>
                )}
                {t && (
                  <>
                    <span className="text-emerald-600 dark:text-emerald-400">
                      {t.passed} passed
                    </span>
                    <span
                      className={
                        t.failed
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-muted"
                      }
                    >
                      {t.failed} failed
                    </span>
                    <span className="text-muted">
                      Assertions {t.assertionsPassed}/{t.assertions}
                    </span>
                    <span className="text-muted">{t.timeMs} ms</span>
                    {report?.stopped === "cancelled" && (
                      <span className="text-amber-600">Cancelled</span>
                    )}
                    {report?.stopped === "failure" && (
                      <span className="text-amber-600">
                        Stopped at the first failure
                      </span>
                    )}
                  </>
                )}
                {!running && !t && (
                  <span className="text-muted">
                    Choose the settings and press Run.
                  </span>
                )}
              </span>
              {report && (
                <span className="ml-auto flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      downloadJson(
                        reportFilename(report.name, "json"),
                        toJsonReport(report),
                      )
                    }
                    className="flex items-center gap-1 rounded-md border border-line-strong px-2 py-1 text-xs hover:bg-hover"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export JSON
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadText(
                        reportFilename(report.name, "xml"),
                        toJUnit(report),
                        "application/xml",
                      )
                    }
                    className="flex items-center gap-1 rounded-md border border-line-strong px-2 py-1 text-xs hover:bg-hover"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export JUnit XML
                  </button>
                </span>
              )}
            </div>

            <div className="flex min-h-0 flex-1 flex-col">
              <ul
                aria-label="Results"
                className="min-h-0 flex-1 overflow-y-auto text-xs"
              >
                {shown.map((r, i) => {
                  const newIteration =
                    iterationCount > 1 &&
                    (i === 0 || shown[i - 1].iteration !== r.iteration);
                  const passedTests = r.tests.filter((x) => x.passed).length;
                  return (
                    <li key={i}>
                      {newIteration && (
                        <div className="bg-sunken px-4 py-1 font-medium text-muted">
                          Iteration {r.iteration}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelected(i)}
                        aria-label={`${r.passed ? "Passed" : "Failed"}: ${r.name}`}
                        aria-pressed={selected === i}
                        className={cn(
                          "flex w-full items-center gap-2 border-b border-line-faint px-4 py-1.5 text-left hover:bg-hover",
                          selected === i && "bg-selected",
                        )}
                      >
                        {r.passed ? (
                          <CircleCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                        ) : (
                          <CircleX className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                        )}
                        <span
                          className={cn(
                            "w-9 shrink-0 font-mono text-[10px] font-semibold",
                            METHOD_COLORS[r.method],
                          )}
                        >
                          {r.method === "DELETE" ? "DEL" : r.method}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {r.name}
                        </span>
                        {r.status !== undefined ? (
                          <span
                            className={cn(
                              "rounded-full px-1.5 font-mono ring-1",
                              statusColor(r.status),
                            )}
                          >
                            {r.status}
                          </span>
                        ) : (
                          <span className="max-w-64 truncate text-rose-600 dark:text-rose-400">
                            {r.error}
                          </span>
                        )}
                        {r.tests.length > 0 && (
                          <span
                            className={
                              passedTests === r.tests.length
                                ? "text-muted"
                                : "text-rose-600 dark:text-rose-400"
                            }
                          >
                            {passedTests}/{r.tests.length} assertions
                          </span>
                        )}
                        <span className="w-14 text-right text-muted">
                          {r.timeMs} ms
                        </span>
                        <span className="w-16 text-right text-muted">
                          {r.sizeBytes !== undefined
                            ? formatBytes(r.sizeBytes)
                            : ""}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {detail && <ResultDetail result={detail} />}
            </div>
          </section>
        </div>
      </div>
    </dialog>
  );
}

/** The selected result's assertions and response. */
function ResultDetail({ result }: { result: RunResult }) {
  const body = useMemo(() => {
    const r = result.response;
    if (!r) return "";
    if (r.bodyEncoding === "base64")
      return `(${formatBytes(r.sizeBytes)} of binary data)`;
    let text = r.body;
    try {
      text = JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      // Not JSON: show it as is.
    }
    return text.length > 50_000
      ? `${text.slice(0, 50_000)}\n… (cut at 50,000 characters)`
      : text;
  }, [result]);

  return (
    <div
      aria-label="Result details"
      role="region"
      className="flex h-1/2 min-h-0 flex-col border-t border-line"
    >
      <div className="flex items-center gap-2 px-4 py-1.5 text-xs">
        <span className="font-medium">{result.name}</span>
        <span className="truncate font-mono text-muted">{result.url}</span>
        {result.response && (
          <span className="ml-auto shrink-0 text-muted">
            {result.status} {result.statusText} · {result.response.url}
          </span>
        )}
      </div>
      {result.tests.length > 0 && (
        <ul className="border-y border-line-faint px-4 py-1 text-xs">
          {result.tests.map((x) => (
            <li key={x.id} className="flex gap-2 py-0.5">
              {x.passed ? (
                <CircleCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
              ) : (
                <CircleX className="h-3.5 w-3.5 shrink-0 text-rose-500" />
              )}
              <span className="font-mono">{x.name}</span>
              <span className="ml-auto text-muted">{x.message}</span>
            </li>
          ))}
        </ul>
      )}
      <pre
        aria-label="Result response body"
        className="min-h-0 flex-1 overflow-auto px-4 py-2 font-mono text-xs whitespace-pre-wrap"
      >
        {result.error ??
          (result.responseDropped
            ? "(Response body was dropped to save memory during this run.)"
            : body)}
      </pre>
    </div>
  );
}
