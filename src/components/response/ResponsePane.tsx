"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Clock, HardDrive, Send } from "lucide-react";
import { cn, formatBytes, statusColor } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

const TABS = ["Body", "Headers", "Cookies"] as const;
type Tab = (typeof TABS)[number];

export default function ResponsePane() {
  const result = useAppStore((s) => s.result);
  const sending = useAppStore((s) => s.sending);
  const [tab, setTab] = useState<Tab>("Body");

  const prettyBody = useMemo(() => {
    if (!result?.ok) return "";
    if (result.bodyEncoding === "base64") {
      return `[binary ${result.contentType || "data"}, ${formatBytes(result.sizeBytes)}]`;
    }
    try {
      return JSON.stringify(JSON.parse(result.body), null, 2);
    } catch {
      return result.body;
    }
  }, [result]);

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
        <div className="flex gap-4 text-sm">
          {TABS.map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={cn(
                "-mb-px py-2",
                tab === t
                  ? "border-b-2 border-orange-500 font-medium"
                  : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200",
              )}
            >
              {t}
              {t === "Headers" && ` (${result.headers.length})`}
              {t === "Cookies" &&
                result.cookies.length > 0 &&
                ` (${result.cookies.length})`}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span
            className={cn(
              "rounded px-2 py-0.5 font-semibold",
              statusColor(result.status),
            )}
          >
            {result.status} {result.statusText}
          </span>
          <span className="flex items-center gap-1 text-zinc-500">
            <Clock className="h-3.5 w-3.5" />
            {result.timeMs} ms
          </span>
          <span className="flex items-center gap-1 text-zinc-500">
            <HardDrive className="h-3.5 w-3.5" />
            {formatBytes(result.sizeBytes)}
          </span>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {tab === "Body" && (
          <pre className="p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">
            {prettyBody}
          </pre>
        )}
        {tab === "Headers" && (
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
        )}
        {tab === "Cookies" &&
          (result.cookies.length === 0 ? (
            <p className="p-4 text-sm text-zinc-500">
              No cookies were set by this response.
            </p>
          ) : (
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
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
      </div>
    </div>
  );
}
