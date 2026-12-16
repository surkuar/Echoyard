"use client";

import { useId, useState } from "react";
import { Trash2 } from "lucide-react";
import {
  ASSERT_OPERATORS,
  type Assertion,
  type AssertOperator,
} from "@/lib/types";
import {
  ASSERT_TARGETS,
  ASSERT_TYPES,
  OPERATOR_LABELS,
  UNARY_OPERATORS,
  newAssertion,
} from "@/lib/assertions";
import type { VariableMap } from "@/lib/variables";
import { cn } from "@/lib/utils";
import VariableInput from "@/components/ui/VariableInput";

interface Props {
  rows: Assertion[];
  onChange: (rows: Assertion[]) => void;
  variables: VariableMap;
}

/**
 * The Assertions table (#48): each row checks one value of the response.
 * A blank row is always shown at the bottom; typing in it adds a new row.
 */
export default function AssertionsEditor({ rows, onChange, variables }: Props) {
  const listId = useId();
  const [blank, setBlank] = useState(() => newAssertion());

  const update = (index: number, patch: Partial<Assertion>) => {
    if (index === rows.length) {
      onChange([...rows, { ...blank, ...patch }]);
      setBlank(newAssertion());
      return;
    }
    onChange(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-hidden rounded-md border border-line">
        <table className="w-full table-fixed text-left" aria-label="Assertions">
          <thead className="bg-panel text-xs text-muted">
            <tr>
              <th className="w-9" aria-label="Enabled" />
              <th className="px-2 py-1.5 font-medium">Target</th>
              <th className="w-40 px-2 py-1.5 font-medium">Operator</th>
              <th className="px-2 py-1.5 font-medium">Expected</th>
              <th className="w-9" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {[...rows, blank].map((r, i) => {
              const isNew = i === rows.length;
              const unary = UNARY_OPERATORS.has(r.operator);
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
                        aria-label={`Enable assertion ${i + 1}`}
                        className="accent-brand-500"
                      />
                    )}
                  </td>
                  <td className="border-l border-line">
                    <VariableInput
                      value={r.target}
                      onChange={(target) => update(i, { target })}
                      variables={variables}
                      placeholder="res.body.id"
                      aria-label={`Assertion target ${i + 1}`}
                      list={`${listId}-targets`}
                      size="sm"
                      className="flex focus-within:bg-brand-500/5"
                    />
                  </td>
                  <td className="border-l border-line">
                    <select
                      value={r.operator}
                      onChange={(e) =>
                        update(i, {
                          operator: e.target.value as AssertOperator,
                        })
                      }
                      aria-label={`Assertion operator ${i + 1}`}
                      className="w-full bg-transparent px-1.5 py-1.5 text-xs outline-none focus:bg-brand-500/5"
                    >
                      {ASSERT_OPERATORS.map((op) => (
                        <option key={op} value={op}>
                          {op}: {OPERATOR_LABELS[op]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="border-l border-line">
                    {unary ? (
                      <span className="block px-2 py-1.5 text-xs text-subtle">
                        No value needed
                      </span>
                    ) : (
                      <VariableInput
                        value={r.expected}
                        onChange={(expected) => update(i, { expected })}
                        variables={variables}
                        placeholder={
                          r.operator === "isType"
                            ? "string, number, array…"
                            : r.operator === "matches"
                              ? "/^ok$/i"
                              : r.operator === "matchesSchema"
                                ? '{"type": "object"} or {{schema}}'
                                : "Value"
                        }
                        aria-label={`Assertion expected value ${i + 1}`}
                        list={
                          r.operator === "isType"
                            ? `${listId}-types`
                            : undefined
                        }
                        size="sm"
                        className="flex focus-within:bg-brand-500/5"
                      />
                    )}
                  </td>
                  <td className="text-center">
                    {!isNew && (
                      <button
                        onClick={() => onChange(rows.filter((_, j) => j !== i))}
                        aria-label={`Delete assertion ${i + 1}`}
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
        <datalist id={`${listId}-targets`}>
          {ASSERT_TARGETS.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <datalist id={`${listId}-types`}>
          {ASSERT_TYPES.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </div>
      <p className="text-xs text-muted">
        Checked after each send; results show in the response&apos;s Tests tab.
        Targets: <code>res.status</code>, <code>res.responseTime</code>,{" "}
        <code>res.headers.&lt;name&gt;</code>, <code>res.body</code> or a JSON
        path such as <code>res.body.items[0].id</code>. Values can use{" "}
        <code>{"{{variables}}"}</code>.
      </p>
    </div>
  );
}
