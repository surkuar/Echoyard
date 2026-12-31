/**
 * Collection runner (#49): send a folder's requests in order, for a number of
 * iterations or one per data-file row, and collect a report. The engine is
 * independent of the store: it is given a `send` function.
 */
import { flattenRequests } from "./tree";
import type {
  CollectionFolder,
  HttpMethod,
  ProxyResponse,
  ProxyResult,
  RequestDraft,
  ScriptLog,
  TestResult,
  ResponseTimings,
} from "./types";

/** A request picked for a run. */
export interface RunItem {
  /** The collection item's id. */
  id: string;
  request: RequestDraft;
  /** Folder names from the run's folder down to the request. */
  path: string[];
  enabled: boolean;
}

/** The requests in `folder`, in tree order, all enabled. */
export function runItems(folder: CollectionFolder): RunItem[] {
  // WebSocket and gRPC requests aren't part of a run.
  const requests = flattenRequests(folder.children).filter(
    ({ node }) => !node.request.kind,
  );
  return requests.map(({ node, path }) => ({
    id: node.id,
    request: node.request,
    path,
    enabled: true,
  }));
}

export interface RunResult {
  /** 1-based. */
  iteration: number;
  itemId: string;
  name: string;
  path: string[];
  method: HttpMethod;
  /** The URL as written, with {{variables}}. */
  url: string;
  status?: number;
  statusText?: string;
  timeMs: number;
  timings?: ResponseTimings;
  sizeBytes?: number;
  error?: string;
  tests: TestResult[];
  /** What the request's scripts logged. */
  logs?: ScriptLog[];
  /** False when the request failed to send or an assertion failed. */
  passed: boolean;
  /** Number of tries taken; set only when retried (> 1). */
  attempts?: number;
  /** The full response, kept in memory to view; not in exported reports. */
  response?: ProxyResponse;
  /** True when the response body was dropped to stay within the memory cap. */
  responseDropped?: boolean;
}

export interface RunTotals {
  requests: number;
  passed: number;
  failed: number;
  assertions: number;
  assertionsPassed: number;
  /** Sum of the requests' times, in ms. */
  timeMs: number;
}

export interface RunReport {
  name: string;
  environment: string | null;
  startedAt: string;
  finishedAt: string;
  iterations: number;
  results: RunResult[];
  totals: RunTotals;
  /** Set when the run ended before every request was sent. */
  stopped?: "cancelled" | "failure";
}

export interface RunOptions {
  items: RunItem[];
  /** Used when there are no data rows. */
  iterations: number;
  /** One iteration per row; its values are variables for that iteration. */
  data?: Record<string, string>[];
  delayMs?: number;
  /** Retries after connection errors, timeouts, or retryStatuses (0 to 5). */
  retries?: number;
  /** Delay between retry attempts in ms when Retry-After is absent. */
  retryDelayMs?: number;
  /** HTTP status codes to retry (default 429, 502, 503, 504). */
  retryStatuses?: number[];
  /** Cap on total response body bytes retained in memory during a run. */
  maxRetainedResponseBytes?: number;
  stopOnFailure?: boolean;
  signal?: AbortSignal;
  name: string;
  environment?: string | null;
  /** Send one request; rejects (or the signal aborts) to cancel. */
  send: (
    item: RunItem,
    variables: Record<string, string>,
    iteration: number,
  ) => Promise<ProxyResult>;
  /** Called after each result, for live progress. */
  onResult?: (result: RunResult, done: number, total: number) => void;
  /** Waits between requests; replaceable in tests. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => Date;
}

export const MAX_ITERATIONS = 1000;
export const MAX_RETAINED_RESPONSE_BYTES = 50 * 1024 * 1024;
export const MAX_RETRIES = 5;
export const DEFAULT_RETRY_STATUSES = [429, 502, 503, 504];
export const MAX_RETRY_AFTER_MS = 60_000;

/** Parse an HTTP Retry-After header (seconds or HTTP-date) into clamped ms. */
export function parseRetryAfterMs(
  headers: [string, string][] | undefined,
  nowMs: number,
): number | undefined {
  const raw = headers
    ?.find(([k]) => k.toLowerCase() === "retry-after")?.[1]
    .trim();
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) {
    return Math.min(MAX_RETRY_AFTER_MS, Number(raw) * 1000);
  }
  const dateMs = Date.parse(raw);
  if (Number.isNaN(dateMs)) return undefined;
  return Math.max(0, Math.min(MAX_RETRY_AFTER_MS, dateMs - nowMs));
}

/** Resolves after `ms`, or early when `signal` aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted || ms <= 0) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done);
  });
}

export function totals(results: RunResult[]): RunTotals {
  const tests = results.flatMap((r) => r.tests);
  return {
    requests: results.length,
    passed: results.filter((r) => r.passed).length,
    failed: results.filter((r) => !r.passed).length,
    assertions: tests.length,
    assertionsPassed: tests.filter((t) => t.passed).length,
    timeMs: results.reduce((n, r) => n + r.timeMs, 0),
  };
}

function toResult(
  item: RunItem,
  iteration: number,
  result: ProxyResult,
  attempts: number,
  totalTimeMs: number,
): RunResult {
  const base = {
    iteration,
    itemId: item.id,
    name: item.request.name,
    path: item.path,
    method: item.request.method,
    url: item.request.url,
    timeMs: totalTimeMs,
    ...(attempts > 1 ? { attempts } : {}),
    ...(result.logs ? { logs: result.logs } : {}),
  };
  if (!result.ok)
    return { ...base, error: result.error, tests: [], passed: false };
  const tests = result.tests ?? [];
  return {
    ...base,
    status: result.status,
    statusText: result.statusText,
    sizeBytes: result.sizeBytes,
    ...(result.timings ? { timings: result.timings } : {}),
    tests,
    passed: tests.every((t) => t.passed),
    response: result,
  };
}

/** Run the enabled items, in order, for each iteration. */
export async function runCollection(options: RunOptions): Promise<RunReport> {
  const now = options.now ?? (() => new Date());
  const wait = options.sleep ?? sleep;
  const items = options.items.filter((i) => i.enabled);
  const rows = options.data?.length
    ? options.data.slice(0, MAX_ITERATIONS)
    : undefined;
  const iterations = rows
    ? rows.length
    : Math.max(1, Math.min(MAX_ITERATIONS, Math.floor(options.iterations)));
  const maxRetainedBytes = Math.max(
    0,
    options.maxRetainedResponseBytes ?? MAX_RETAINED_RESPONSE_BYTES,
  );
  const maxRetries = Math.max(
    0,
    Math.min(MAX_RETRIES, Math.floor(options.retries ?? 0)),
  );
  const retryDelayMs = Math.max(0, options.retryDelayMs ?? 0);
  const retryStatusSet = new Set(
    options.retryStatuses ?? DEFAULT_RETRY_STATUSES,
  );
  const total = items.length * iterations;
  const startedAt = now().toISOString();
  const results: RunResult[] = [];
  let retainedBytes = 0;
  let stopped: RunReport["stopped"];

  run: for (let i = 1; i <= iterations; i++) {
    const variables = rows?.[i - 1] ?? {};
    for (const item of items) {
      if (options.signal?.aborted) {
        stopped = "cancelled";
        break run;
      }
      if (results.length && options.delayMs)
        await wait(options.delayMs, options.signal);
      if (options.signal?.aborted) {
        stopped = "cancelled";
        break run;
      }
      let sent!: ProxyResult;
      let attempts = 0;
      let totalTimeMs = 0;
      for (let attempt = 1; attempt <= 1 + maxRetries; attempt++) {
        attempts = attempt;
        try {
          sent = await options.send(item, variables, i);
        } catch (err) {
          if (options.signal?.aborted) {
            stopped = "cancelled";
            break run;
          }
          sent = {
            ok: false,
            error: (err as Error).message,
            timeMs: 0,
            retryable: true,
          };
        }
        totalTimeMs += sent.timeMs;
        const shouldRetry = sent.ok
          ? retryStatusSet.has(sent.status)
          : sent.retryable === true;
        if (!shouldRetry || attempt > maxRetries) break;
        const headerDelay = sent.ok
          ? parseRetryAfterMs(sent.headers, now().getTime())
          : undefined;
        await wait(headerDelay ?? retryDelayMs, options.signal);
        if (options.signal?.aborted) {
          stopped = "cancelled";
          break run;
        }
      }
      const result = toResult(item, i, sent, attempts, totalTimeMs);
      results.push(result);
      if (result.response) {
        retainedBytes +=
          result.response.sizeBytes ?? result.response.body.length;
        while (retainedBytes > maxRetainedBytes) {
          let evict = results.findIndex(
            (r, idx) => idx < results.length - 1 && r.passed && r.response,
          );
          if (evict === -1) {
            evict = results.findIndex(
              (r, idx) => idx < results.length - 1 && r.response,
            );
          }
          if (evict === -1) break;
          const prev = results[evict];
          const bytes = prev.response!.sizeBytes ?? prev.response!.body.length;
          results[evict] = {
            ...prev,
            response: undefined,
            responseDropped: true,
          };
          retainedBytes -= bytes;
        }
      }
      options.onResult?.(result, results.length, total);
      if (!result.passed && options.stopOnFailure) {
        stopped = "failure";
        break run;
      }
    }
  }

  return {
    name: options.name,
    environment: options.environment ?? null,
    startedAt,
    finishedAt: now().toISOString(),
    iterations,
    results,
    totals: totals(results),
    ...(stopped ? { stopped } : {}),
  };
}

// ---------- data files ----------

/** Split CSV text into rows of fields, with "quoted" fields and "" escapes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

const asText = (v: unknown): string =>
  v === null || v === undefined
    ? ""
    : typeof v === "object"
      ? JSON.stringify(v)
      : String(v);

/**
 * Read a data file: a JSON array of objects, or CSV with a header row. Each
 * row becomes one iteration's variables. Throws with a readable message.
 */
export function parseDataFile(
  text: string,
  filename = "",
): Record<string, string>[] {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("The data file is empty.");
  const json = /\.json$/i.test(filename) || /^[[{]/.test(trimmed);
  if (json) {
    let data: unknown;
    try {
      data = JSON.parse(trimmed);
    } catch {
      throw new Error("The data file isn't valid JSON.");
    }
    if (
      !Array.isArray(data) ||
      !data.every((r) => r && typeof r === "object" && !Array.isArray(r))
    )
      throw new Error(
        "A JSON data file must be an array of objects, one per iteration.",
      );
    if (!data.length) throw new Error("The data file has no rows.");
    return data.map((r: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [k, asText(v)])),
    );
  }
  const [header, ...rows] = parseCsv(trimmed);
  const keys = header.map((h) => h.trim());
  if (!rows.length) throw new Error("The data file has no rows.");
  return rows.map((r) =>
    Object.fromEntries(keys.flatMap((k, i) => (k ? [[k, r[i] ?? ""]] : []))),
  );
}

// ---------- reports ----------

/** The report without responses, ready to save as JSON. */
export function toJsonReport(report: RunReport): object {
  return {
    app: "echoyard",
    kind: "run-report",
    version: 1,
    ...report,
    results: report.results.map((r) => {
      const copy = { ...r };
      delete copy.response;
      return copy;
    }),
  };
}

const xml = (s: string) =>
  s
    // Characters XML 1.0 doesn't allow at all.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const seconds = (ms: number) => (ms / 1000).toFixed(3);

/** The report as JUnit XML: a test suite per iteration, a case per request. */
export function toJUnit(report: RunReport): string {
  const t = report.totals;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="${xml(report.name)}" tests="${t.requests}" failures="${t.failed}" time="${seconds(t.timeMs)}">`,
  ];
  for (let i = 1; i <= report.iterations; i++) {
    const results = report.results.filter((r) => r.iteration === i);
    if (!results.length) continue;
    const s = totals(results);
    const suite =
      report.iterations > 1 ? `${report.name} (iteration ${i})` : report.name;
    lines.push(
      `  <testsuite name="${xml(suite)}" tests="${s.requests}" failures="${s.failed}" errors="0" skipped="0" time="${seconds(s.timeMs)}" timestamp="${xml(report.startedAt)}">`,
    );
    for (const r of results) {
      const classname = [report.name, ...r.path].join(" / ");
      const open = `    <testcase classname="${xml(classname)}" name="${xml(`${r.method} ${r.name}`)}" time="${seconds(r.timeMs)}"`;
      if (r.passed) {
        lines.push(`${open} />`);
        continue;
      }
      lines.push(`${open}>`);
      const failed = r.tests.filter((x) => !x.passed);
      const message = r.error
        ? r.error
        : `${failed.length} of ${r.tests.length} assertion(s) failed`;
      const detail = r.error
        ? r.error
        : failed.map((x) => `${x.name}: ${x.message}`).join("\n");
      lines.push(
        `      <failure message="${xml(message)}" type="${r.error ? "RequestError" : "AssertionFailure"}">${xml(detail)}</failure>`,
      );
      lines.push("    </testcase>");
    }
    lines.push("  </testsuite>");
  }
  lines.push("</testsuites>", "");
  return lines.join("\n");
}

/** The report as one self-contained HTML page. */
export function toHtml(report: RunReport): string {
  const t = report.totals;
  const rows = report.results.map((r) => {
    const failed = r.tests.filter((x) => !x.passed);
    const notes = [
      ...(r.error ? [r.error] : []),
      ...failed.map((x) => `${x.name}: ${x.message}`),
    ];
    const cells = [
      r.passed ? "Passed" : "Failed",
      `${r.method} ${[...r.path, r.name].join(" / ")}`,
      ...(report.iterations > 1 ? [String(r.iteration)] : []),
      r.status === undefined ? "" : String(r.status),
      `${Math.round(r.timeMs)} ms`,
      r.tests.length
        ? `${r.tests.length - failed.length}/${r.tests.length}`
        : "",
    ];
    return `<tr class="${r.passed ? "pass" : "fail"}">${cells.map((c) => `<td>${xml(c)}</td>`).join("")}<td>${notes.map(xml).join("<br>")}</td></tr>`;
  });
  const heads = [
    "Result",
    "Request",
    ...(report.iterations > 1 ? ["Iteration"] : []),
    "Status",
    "Time",
    "Assertions",
    "Failures",
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${xml(report.name)}: run report</title>
<style>
body { font: 14px system-ui, sans-serif; margin: 2rem; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #ccc; padding: 4px 8px; text-align: left; vertical-align: top; }
.pass td:first-child { color: #15803d; }
.fail td:first-child { color: #b91c1c; }
</style>
</head>
<body>
<h1>${xml(report.name)}</h1>
<p>${xml(report.environment ?? "No environment")}, ${xml(report.startedAt)}</p>
<p>${t.requests} requests, ${t.failed} failed. ${t.assertions} assertions, ${t.assertions - t.assertionsPassed} failed.${report.stopped ? " Stopped early." : ""}</p>
<table>
<thead><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead>
<tbody>
${rows.join("\n")}
</tbody>
</table>
</body>
</html>
`;
}

/** File name for a report, e.g. "shop-run-2026-12-11.xml". */
export function reportFilename(
  name: string,
  ext: "json" | "xml",
  date = new Date(),
): string {
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "collection";
  return `${slug}-run-${date.toISOString().slice(0, 10)}.${ext}`;
}
