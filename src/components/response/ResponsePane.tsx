"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Copy,
  HardDrive,
  Search,
  Send,
} from "lucide-react";
import { beautifyXml } from "@/lib/format";
import { containerPaths, matchingPaths, type Json } from "@/lib/jsonTree";
import type { ProxyResponse } from "@/lib/types";
import { cn, formatBytes, statusColor } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import CodeEditor, { type CodeLanguage } from "@/components/ui/CodeEditor";
import JsonTree from "./JsonTree";

const TABS = ["Body", "Headers", "Cookies"] as const;
type Tab = (typeof TABS)[number];
type View = "pretty" | "raw";

const tabClass = (active: boolean) =>
  cn(
    "-mb-px py-2",
    active
      ? "border-b-2 border-orange-500 font-medium"
      : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200",
  );

function languageOf(contentType: string): CodeLanguage {
  const ct = contentType.toLowerCase();
  if (ct.includes("json")) return "json";
  if (ct.includes("xml") || ct.includes("html")) return "xml";
  return "text";
}

export default function ResponsePane() {
  const result = useAppStore((s) => s.result);
  const sending = useAppStore((s) => s.sending);
  const [tab, setTab] = useState<Tab>("Body");

  if (!result) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-zinc-500">
        <Send className="h-6 w-6" />
        {sending ? "Sending…" : "Enter a URL and click Send to get a response."}
      </div>
    );
  }

  if (!result.ok) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm">
        <AlertTriangle className="h-6 w-6 text-rose-500" />
        <p className="font-medium">Request failed</p>
        <p className="max-w-xl text-zinc-500">{result.error}</p>
      </div>
    );
  }

  return (
    <div className={cn("flex h-full flex-col", sending && "opacity-60")}>
      <div className="flex items-center justify-between border-b border-zinc-200 px-3 dark:border-zinc-800">
        <div
          className="flex gap-4 text-sm"
          role="tablist"
          aria-label="Response"
        >
          {TABS.map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={tabClass(tab === t)}
            >
              {t}
              {t === "Headers" && ` (${result.headers.length})`}
              {t === "Cookies" &&
                result.cookies.length > 0 &&
                ` (${result.cookies.length})`}
            </button>
          ))}
        </div>
        <div
          className="flex items-center gap-3 text-xs"
          aria-label="Response status"
        >
          <span
            className={cn(
              "rounded px-2 py-0.5 font-semibold",
              statusColor(result.status),
            )}
          >
            {result.status} {result.statusText}
          </span>
          <span
            className="flex items-center gap-1 text-zinc-500"
            title="Response time"
          >
            <Clock className="h-3.5 w-3.5" />
            {result.timeMs} ms
          </span>
          <span
            className="flex items-center gap-1 text-zinc-500"
            title="Response size"
          >
            <HardDrive className="h-3.5 w-3.5" />
            {formatBytes(result.sizeBytes)}
          </span>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {tab === "Body" && (
          // Reset search/collapse state for each new response.
          <BodyView
            key={`${result.url}|${result.timeMs}|${result.sizeBytes}`}
            result={result}
          />
        )}
        {tab === "Headers" && (
          <div className="h-full overflow-auto">
            <table className="w-full text-xs">
              <tbody>
                {result.headers.map(([k, v], i) => (
                  <tr
                    key={i}
                    className="border-b border-zinc-100 dark:border-zinc-900"
                  >
                    <td className="w-1/3 px-3 py-1.5 font-mono font-medium">
                      {k}
                    </td>
                    <td className="px-3 py-1.5 font-mono break-all text-zinc-600 dark:text-zinc-400">
                      {v}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {tab === "Cookies" && <CookiesView result={result} />}
      </div>
    </div>
  );
}

function BodyView({ result }: { result: ProxyResponse }) {
  const [view, setView] = useState<View>("pretty");
  const [search, setSearch] = useState("");
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const binary = result.bodyEncoding === "base64";
  const language = languageOf(result.contentType);

  const json = useMemo<{ ok: true; data: Json } | { ok: false }>(() => {
    if (binary) return { ok: false };
    try {
      return { ok: true, data: JSON.parse(result.body) as Json };
    } catch {
      return { ok: false };
    }
  }, [result.body, binary]);

  const pretty = useMemo(() => {
    if (json.ok) return JSON.stringify(json.data, null, 2);
    if (language === "xml") {
      const x = beautifyXml(result.body);
      return x.ok ? x.text : result.body;
    }
    return result.body;
  }, [json, language, result.body]);

  const matchCount = useMemo(
    () => (json.ok && search ? matchingPaths(json.data, search).count : 0),
    [json, search],
  );

  if (binary) {
    return (
      <p className="p-4 text-sm text-zinc-500">
        Binary response ({result.contentType || "unknown type"},{" "}
        {formatBytes(result.sizeBytes)}) can&apos;t be shown as text.
      </p>
    );
  }

  const copy = async () => {
    await navigator.clipboard.writeText(view === "raw" ? result.body : pretty);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const toggle = (path: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const showTree = view === "pretty" && json.ok;
  const iconButton =
    "rounded p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-zinc-100 px-3 py-1.5 dark:border-zinc-900">
        <div className="flex overflow-hidden rounded-md border border-zinc-200 text-xs dark:border-zinc-800">
          {(["pretty", "raw"] as const).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              aria-pressed={view === v}
              className={cn(
                "px-2 py-0.5 capitalize",
                view === v
                  ? "bg-orange-500 text-white"
                  : "hover:bg-zinc-100 dark:hover:bg-zinc-800",
              )}
            >
              {v}
            </button>
          ))}
        </div>

        {showTree && (
          <>
            <label className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-zinc-200 px-2 py-0.5 text-xs focus-within:border-orange-500 dark:border-zinc-800">
              <Search className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search keys and values"
                aria-label="Search response"
                className="min-w-0 flex-1 bg-transparent outline-none"
              />
              {search && (
                <span className="shrink-0 text-zinc-500" aria-live="polite">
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
                  new Set(
                    json.ok
                      ? containerPaths(json.data).filter((p) => p !== "$")
                      : [],
                  ),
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
          <span className="flex-1 text-xs text-zinc-500">
            Press Ctrl/⌘+F inside the body to search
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
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {showTree ? (
          <div className="p-3">
            <JsonTree
              data={json.data}
              search={search}
              collapsed={collapsed}
              onToggle={toggle}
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

function CookiesView({ result }: { result: ProxyResponse }) {
  if (result.cookies.length === 0) {
    return (
      <p className="p-4 text-sm text-zinc-500">
        No cookies were set by this response.
      </p>
    );
  }
  return (
    <div className="h-full overflow-auto">
      <table className="w-full text-xs">
        <thead className="text-left text-zinc-500">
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
          </tr>
        </thead>
        <tbody>
          {result.cookies.map((c, i) => (
            <tr
              key={i}
              className="border-t border-zinc-100 font-mono dark:border-zinc-900"
            >
              <td className="px-3 py-1.5">{c.name}</td>
              <td className="px-3 py-1.5 break-all">{c.value}</td>
              <td className="px-3 py-1.5">{c.domain ?? ""}</td>
              <td className="px-3 py-1.5">{c.path ?? ""}</td>
              <td className="px-3 py-1.5">{c.expires ?? "Session"}</td>
              <td className="px-3 py-1.5">{c.httpOnly ? "✓" : ""}</td>
              <td className="px-3 py-1.5">{c.secure ? "✓" : ""}</td>
              <td className="px-3 py-1.5">{c.sameSite ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
