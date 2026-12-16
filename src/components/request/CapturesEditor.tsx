"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { newCapture } from "@/lib/captures";
import { CAPTURE_SCOPES, type Capture, type CaptureScope } from "@/lib/types";
import { cn } from "@/lib/utils";

const cell =
  "w-full bg-transparent px-2 py-1.5 font-mono text-xs outline-none focus:bg-brand-500/5";

/**
 * Variables set from each response (#89). A blank row is always shown at the
 * bottom; typing in it adds a new row.
 */
export default function CapturesEditor({
  rows,
  onChange,
}: {
  rows: Capture[];
  onChange: (rows: Capture[]) => void;
}) {
  const [blank, setBlank] = useState(() => newCapture());

  const update = (index: number, patch: Partial<Capture>) => {
    if (index === rows.length) {
      onChange([...rows, { ...blank, ...patch }]);
      setBlank(newCapture());
      return;
    }
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold text-muted">
        Set from the response
      </h3>
      <div className="overflow-hidden rounded-md border border-line">
        <table
          className="w-full table-fixed text-left"
          aria-label="Set from the response"
        >
          <thead className="bg-panel text-xs text-muted">
            <tr>
              <th className="w-9" aria-label="Enabled" />
              <th className="px-2 py-1.5 font-medium">Variable</th>
              <th className="px-2 py-1.5 font-medium">Value of</th>
              <th className="w-36 px-2 py-1.5 font-medium">Scope</th>
              <th className="w-9" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {[...rows, blank].map((r, i) => {
              const isNew = i === rows.length;
              return (
                <tr
                  key={r.id}
                  className={cn(
                    "group border-t border-line",
                    !r.enabled && "opacity-50",
                  )}
                >
                  <td className="px-2">
                    {!isNew && (
                      <input
                        type="checkbox"
                        checked={r.enabled}
                        onChange={(e) =>
                          update(i, { enabled: e.target.checked })
                        }
                        aria-label={`Enable capture ${i + 1}`}
                        className="accent-brand-500"
                      />
                    )}
                  </td>
                  <td className="border-l border-line">
                    <input
                      value={r.name}
                      onChange={(e) => update(i, { name: e.target.value })}
                      placeholder="token"
                      aria-label={`Capture name ${i + 1}`}
                      className={cell}
                    />
                  </td>
                  <td className="border-l border-line">
                    <input
                      value={r.target}
                      onChange={(e) => update(i, { target: e.target.value })}
                      placeholder="res.body.data.token"
                      aria-label={`Capture target ${i + 1}`}
                      className={cell}
                    />
                  </td>
                  <td className="border-l border-line">
                    <select
                      value={r.scope}
                      onChange={(e) =>
                        update(i, { scope: e.target.value as CaptureScope })
                      }
                      aria-label={`Capture scope ${i + 1}`}
                      className={cell}
                    >
                      {CAPTURE_SCOPES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="text-center">
                    {!isNew && (
                      <button
                        onClick={() => onChange(rows.filter((_, j) => j !== i))}
                        aria-label={`Delete capture ${i + 1}`}
                        className="rounded p-1 text-subtle opacity-0 group-hover:opacity-100 hover:bg-hover hover:text-rose-500 focus:opacity-100"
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
      </div>
    </div>
  );
}
