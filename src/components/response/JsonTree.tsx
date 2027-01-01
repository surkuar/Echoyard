"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Variable, CircleCheck } from "lucide-react";
import {
  entries,
  isContainer,
  LosslessNumber,
  matchingPaths,
  type Json,
} from "@/lib/jsonTree";

import { bodyAssertionPick, type AssertionPick } from "@/lib/responseAssertion";

interface Props {
  data: Json;
  /** Case-insensitive text to highlight in keys and values. */
  search: string;
  /** Paths collapsed by the user. Root is "$". */
  collapsed: Set<string>;
  onToggle: (path: string) => void;
  /** Offered on each value: keep it as a variable (#89). */
  onPick?: Pick;
  onAssert?: (picked: AssertionPick) => void;
}

type Pick = (keys: (string | number)[], value: Json) => void;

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
      <mark key={at} className="rounded-sm bg-mark text-fg">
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
  if (value === null) return <span className="text-syn-null italic">null</span>;
  if (typeof value === "boolean")
    return (
      <span className="text-syn-bool">
        <Highlight text={String(value)} search={search} />
      </span>
    );
  if (typeof value === "number" || value instanceof LosslessNumber)
    return (
      <span className="text-syn-number">
        <Highlight text={String(value)} search={search} />
      </span>
    );
  return (
    <span className="break-all text-syn-string">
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
  keys,
  onPick,
  onAssert,
}: {
  name: string | null;
  value: Json;
  path: string;
  search: string;
  matches: Set<string>;
  collapsed: Set<string>;
  onToggle: (path: string) => void;
  last: boolean;
  keys: (string | number)[];
  onPick?: Pick;
  onAssert?: (picked: AssertionPick) => void;
}) {
  const [shown, setShown] = useState(PAGE);
  const label =
    name === null ? null : (
      <>
        <span className="text-syn-key">
          &quot;
          <Highlight text={name} search={search} />
          &quot;
        </span>
        <span className="text-syn-punct">: </span>
      </>
    );
  const comma = last ? null : <span className="text-syn-punct">,</span>;
  const pick = onPick && (
    <button
      onClick={() => onPick(keys, value)}
      aria-label={`Set ${keys.at(-1) ?? "root"} as variable`}
      title="Set as variable…"
      className="ml-1 align-middle text-subtle opacity-0 group-hover/value:opacity-100 hover:text-brand-600 focus:opacity-100"
    >
      <Variable className="h-3.5 w-3.5" />
    </button>
  );

  const assertion = onAssert && bodyAssertionPick(keys, value);
  const assert = assertion && (
    <button
      type="button"
      onClick={() => onAssert?.(assertion)}
      aria-label={`Add assertion for ${keys.at(-1) ?? "root"}`}
      title="Add assertion…"
      className="ml-1 align-middle text-subtle opacity-0 group-hover/value:opacity-100 hover:text-brand-600 focus:opacity-100"
    >
      <CircleCheck className="h-3.5 w-3.5" />
    </button>
  );

  if (!isContainer(value)) {
    return (
      <div className="group/value pl-4">
        {label}
        <Primitive value={value} search={search} />
        {comma}
        {pick}
        {assert}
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
      <div className="group/value pl-4">
        {label}
        <span className="text-syn-punct">
          {open}
          {close}
        </span>
        {comma}
        {assert}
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
        className="absolute top-0.5 left-0 text-subtle hover:text-fg"
      >
        {isCollapsed ? (
          <ChevronRight className="h-3.5 w-3.5" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5" />
        )}
      </button>
      <span className="group/value">
        {label}
        <span className="text-syn-punct">{open}</span>
        {pick}
        {assert}
      </span>
      {isCollapsed ? (
        <>
          <button
            onClick={() => onToggle(path)}
            className="mx-1 rounded bg-selected px-1 text-fg-soft"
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
          <span className="text-syn-punct">{close}</span>
          {comma}
        </>
      ) : (
        <>
          <div className="border-l border-line">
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
                keys={[...keys, isArray ? i : k]}
                onPick={onPick}
                onAssert={onAssert}
              />
            ))}
            {items.length > shown && (
              <button
                onClick={() => setShown((n) => n + PAGE)}
                className="ml-4 text-brand-600 hover:underline dark:text-brand-300"
              >
                Show {Math.min(PAGE, items.length - shown)} more of{" "}
                {items.length - shown}…
              </button>
            )}
          </div>
          <span className="text-syn-punct">{close}</span>
          {comma}
        </>
      )}
    </div>
  );
}

/** Collapsible, searchable JSON viewer. */
export default function JsonTree({
  data,
  search,
  collapsed,
  onToggle,
  onPick,
  onAssert,
}: Props) {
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
        keys={[]}
        onPick={onPick}
        onAssert={onAssert}
      />
    </div>
  );
}
