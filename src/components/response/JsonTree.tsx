"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import {
  entries,
  isContainer,
  LosslessNumber,
  matchingPaths,
  type Json,
} from "@/lib/jsonTree";

interface Props {
  data: Json;
  /** Case-insensitive text to highlight in keys and values. */
  search: string;
  /** Paths collapsed by the user. Root is "$". */
  collapsed: Set<string>;
  onToggle: (path: string) => void;
}

const PAGE = 200;

function Highlight({ text, search }: { text: string; search: string }) {
  if (!search) return <>{text}</>;
  const parts: ReactNode[] = [];
  const lower = text.toLowerCase();
  const needle = search.toLowerCase();
  let i = 0;
  let at = lower.indexOf(needle);
  while (at !== -1) {
    if (at > i) parts.push(text.slice(i, at));
    parts.push(
      <mark key={at} className="rounded-sm bg-yellow-300 text-zinc-900">
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    i = at + needle.length;
    at = lower.indexOf(needle, i);
  }
  if (i < text.length) parts.push(text.slice(i));
  return <>{parts}</>;
}

function Primitive({ value, search }: { value: Json; search: string }) {
  if (value === null) return <span className="text-zinc-500">null</span>;
  if (typeof value === "boolean")
    return (
      <span className="text-violet-600 dark:text-violet-400">
        <Highlight text={String(value)} search={search} />
      </span>
    );
  if (typeof value === "number" || value instanceof LosslessNumber)
    return (
      <span className="text-sky-600 dark:text-sky-400">
        <Highlight text={String(value)} search={search} />
      </span>
    );
  return (
    <span className="break-all text-emerald-700 dark:text-emerald-400">
      &quot;
      <Highlight text={value as string} search={search} />
      &quot;
    </span>
  );
}

function Node({
  name,
  value,
  path,
  search,
  matches,
  collapsed,
  onToggle,
  last,
}: {
  name: string | null;
  value: Json;
  path: string;
  search: string;
  matches: Set<string>;
  collapsed: Set<string>;
  onToggle: (path: string) => void;
  last: boolean;
}) {
  const [shown, setShown] = useState(PAGE);
  const label =
    name === null ? null : (
      <>
        <span className="text-rose-700 dark:text-rose-300">
          &quot;
          <Highlight text={name} search={search} />
          &quot;
        </span>
        <span className="text-zinc-500">: </span>
      </>
    );
  const comma = last ? null : <span className="text-zinc-500">,</span>;

  if (!isContainer(value)) {
    return (
      <div className="pl-4">
        {label}
        <Primitive value={value} search={search} />
        {comma}
      </div>
    );
  }

  const items = entries(value);
  const isArray = Array.isArray(value);
  const [open, close] = isArray ? ["[", "]"] : ["{", "}"];
  // A search match forces its ancestors open.
  const isCollapsed = collapsed.has(path) && !(search && matches.has(path));

  if (items.length === 0) {
    return (
      <div className="pl-4">
        {label}
        <span className="text-zinc-500">
          {open}
          {close}
        </span>
        {comma}
      </div>
    );
  }

  return (
    <div className="relative pl-4">
      <button
        onClick={() => onToggle(path)}
        aria-label={
          isCollapsed
            ? `Expand ${name ?? "root"}`
            : `Collapse ${name ?? "root"}`
        }
        aria-expanded={!isCollapsed}
        className="absolute top-0.5 left-0 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
      >
        {isCollapsed ? (
          <ChevronRight className="h-3.5 w-3.5" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5" />
        )}
      </button>
      {label}
      <span className="text-zinc-500">{open}</span>
      {isCollapsed ? (
        <>
          <button
            onClick={() => onToggle(path)}
            className="mx-1 rounded bg-zinc-200 px-1 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
          >
            {items.length}{" "}
            {isArray
              ? items.length === 1
                ? "item"
                : "items"
              : items.length === 1
                ? "key"
                : "keys"}
          </button>
          <span className="text-zinc-500">{close}</span>
          {comma}
        </>
      ) : (
        <>
          <div className="border-l border-zinc-200 dark:border-zinc-800">
            {items.slice(0, shown).map(([k, child], i) => (
              <Node
                key={k}
                name={isArray ? null : k}
                value={child}
                path={`${path}.${k}`}
                search={search}
                matches={matches}
                collapsed={collapsed}
                onToggle={onToggle}
                last={i === items.length - 1}
              />
            ))}
            {items.length > shown && (
              <button
                onClick={() => setShown((n) => n + PAGE)}
                className="ml-4 text-orange-600 hover:underline dark:text-orange-400"
              >
                Show {Math.min(PAGE, items.length - shown)} more of{" "}
                {items.length - shown}…
              </button>
            )}
          </div>
          <span className="text-zinc-500">{close}</span>
          {comma}
        </>
      )}
    </div>
  );
}

/** Collapsible, searchable JSON viewer. */
export default function JsonTree({ data, search, collapsed, onToggle }: Props) {
  const { paths } = useMemo(() => matchingPaths(data, search), [data, search]);
  return (
    <div
      className="font-mono text-xs leading-relaxed"
      role="tree"
      aria-label="JSON response"
    >
      <Node
        name={null}
        value={data}
        path="$"
        search={search}
        matches={paths}
        collapsed={collapsed}
        onToggle={onToggle}
        last
      />
    </div>
  );
}
