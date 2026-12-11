"use client";

import { useId, useRef, useState } from "react";
import { GripVertical, Trash2 } from "lucide-react";
import type { KeyValue } from "@/lib/types";
import type { VariableMap } from "@/lib/variables";
import VariableInput from "./VariableInput";
import FilePicker from "./FilePicker";
import { cn, uid } from "@/lib/utils";

interface Props {
  rows: KeyValue[];
  onChange: (rows: KeyValue[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  /** Autocomplete suggestions for the key column. */
  keySuggestions?: string[];
  /** Autocomplete suggestions for the value column, given the row's key. */
  valueSuggestions?: (key: string) => string[];
  /** Accessible name for the table, e.g. "Query parameters". */
  label: string;
  /** When given, cells highlight and autocomplete {{variables}}. */
  variables?: VariableMap;
  /** Let each row be text or a file (form-data). */
  files?: boolean;
}

const cell =
  "w-full min-w-0 bg-transparent px-2 py-1.5 font-mono text-xs outline-none placeholder:text-subtle focus:bg-brand-500/5";

/**
 * Editable key-value table: toggle, edit, delete and drag to reorder rows.
 * A blank row is always shown at the bottom; typing in it adds a new row.
 */
export default function KeyValueEditor({
  rows,
  onChange,
  keyPlaceholder = "Key",
  valuePlaceholder = "Value",
  keySuggestions,
  valueSuggestions,
  label,
  variables,
  files,
}: Props) {
  const listId = useId();
  const dragIndex = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  // Stable id for the trailing blank row so focus survives the first keystroke.
  const [newRowId, setNewRowId] = useState(uid);

  const update = (index: number, patch: Partial<KeyValue>) => {
    if (index === rows.length) {
      onChange([
        ...rows,
        { id: newRowId, key: "", value: "", enabled: true, ...patch },
      ]);
      setNewRowId(uid());
      return;
    }
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const remove = (index: number) =>
    onChange(rows.filter((_, i) => i !== index));

  const move = (from: number, to: number) => {
    if (from === to) return;
    const next = [...rows];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onChange(next);
  };

  const display = [
    ...rows,
    { id: newRowId, key: "", value: "", enabled: true },
  ];

  return (
    <div className="overflow-hidden rounded-md border border-line">
      <table className="w-full table-fixed text-left" aria-label={label}>
        <thead className="bg-panel text-xs text-muted">
          <tr>
            <th className="w-14" aria-label="Enabled" />
            <th className="px-2 py-1.5 font-medium">{keyPlaceholder}</th>
            <th className="px-2 py-1.5 font-medium">{valuePlaceholder}</th>
            <th className="w-9" aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {display.map((r, i) => {
            const isNew = i === rows.length;
            const valueListId = `${listId}-v-${i}`;
            const suggestions = valueSuggestions?.(r.key) ?? [];
            return (
              <tr
                key={r.id}
                onDragOver={(e) => {
                  if (dragIndex.current === null || isNew) return;
                  e.preventDefault();
                  setDragOver(i);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex.current !== null && !isNew)
                    move(dragIndex.current, i);
                  dragIndex.current = null;
                  setDragOver(null);
                }}
                className={cn(
                  "group border-t border-line",
                  !r.enabled && "opacity-50",
                  dragOver === i && "bg-brand-500/10",
                )}
              >
                <td className="px-1">
                  <div className="flex items-center gap-1">
                    <span
                      draggable={!isNew}
                      onDragStart={() => (dragIndex.current = i)}
                      onDragEnd={() => {
                        dragIndex.current = null;
                        setDragOver(null);
                      }}
                      className={cn(
                        "cursor-grab text-subtle",
                        isNew
                          ? "invisible"
                          : "opacity-0 group-hover:opacity-100",
                      )}
                      title="Drag to reorder"
                    >
                      <GripVertical className="h-3.5 w-3.5" />
                    </span>
                    {!isNew && (
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        onChange={(e) =>
                          update(i, { enabled: e.target.checked })
                        }
                        aria-label={`Enable ${r.key || "row"}`}
                        className="accent-brand-500"
                      />
                    )}
                  </div>
                </td>
                <td className="border-l border-line">
                  <Cell
                    value={r.key}
                    onChange={(key) => update(i, { key })}
                    placeholder={
                      isNew
                        ? `Add ${keyPlaceholder.toLowerCase()}`
                        : keyPlaceholder
                    }
                    label={`${label} key ${i + 1}`}
                    list={keySuggestions ? `${listId}-k` : undefined}
                    variables={variables}
                  />
                </td>
                <td className="border-l border-line">
                  <div className="flex items-center">
                    {files && (
                      <select
                        value={r.type ?? "text"}
                        onChange={(e) =>
                          update(i, {
                            type: e.target.value as "text" | "file",
                          })
                        }
                        aria-label={`${label} type ${i + 1}`}
                        className="shrink-0 bg-transparent pl-1.5 text-xs text-muted outline-none"
                      >
                        <option value="text">Text</option>
                        <option value="file">File</option>
                      </select>
                    )}
                    {files && r.type === "file" ? (
                      <FilePicker
                        file={r.file}
                        onChange={(file) =>
                          update(i, {
                            file,
                            // Name the field after the file if it has no name yet.
                            ...(r.key ? {} : { key: "file" }),
                          })
                        }
                        label={`${label} file ${i + 1}`}
                        className="px-2 py-1"
                      />
                    ) : (
                      <Cell
                        value={r.value}
                        onChange={(value) => update(i, { value })}
                        placeholder={valuePlaceholder}
                        label={`${label} value ${i + 1}`}
                        list={suggestions.length ? valueListId : undefined}
                        variables={variables}
                      />
                    )}
                  </div>
                  {suggestions.length > 0 && (
                    <datalist id={valueListId}>
                      {suggestions.map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                  )}
                </td>
                <td className="text-center">
                  {!isNew && (
                    <button
                      onClick={() => remove(i)}
                      aria-label={`Delete ${r.key || "row"}`}
                      className="rounded p-1 text-subtle opacity-0 group-hover:opacity-100 hover:text-rose-500 focus:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {keySuggestions && (
        <datalist id={`${listId}-k`}>
          {keySuggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
    </div>
  );
}

/** A plain input, or one that highlights {{variables}} when given them. */
function Cell({
  value,
  onChange,
  placeholder,
  label,
  list,
  variables,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  list?: string;
  variables?: VariableMap;
}) {
  if (variables)
    return (
      <VariableInput
        value={value}
        onChange={onChange}
        variables={variables}
        placeholder={placeholder}
        aria-label={label}
        list={list}
        size="sm"
        className="flex focus-within:bg-brand-500/5"
      />
    );
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={label}
      list={list}
      spellCheck={false}
      className={cell}
    />
  );
}
