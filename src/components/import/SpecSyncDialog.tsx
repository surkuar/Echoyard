"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { MAX_IMPORT_BYTES, prepareImport } from "@/lib/formats/detect";
import {
  applySync,
  defaultChoice,
  missingVariables,
  planSync,
} from "@/lib/formats/openapiSync";
import type { CollectionFolder, SpecSource } from "@/lib/types";
import { layeredVariableMap, variableLayers } from "@/lib/variables";
import {
  isTabDirty,
  selectActiveEnvironment,
  selectTabs,
  useAppStore,
} from "@/store/useAppStore";

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * Compare a collection with its OpenAPI spec (#144), show what the spec
 * changed, and apply what is ticked.
 */
export default function SpecSyncDialog() {
  const id = useAppStore((s) => s.syncingId);
  const close = useAppStore((s) => s.syncWithSpec);
  const collection = useAppStore((s) => s.collections.find((c) => c.id === id));
  return collection ? (
    <Dialog
      key={collection.id}
      collection={collection}
      onClose={() => close(null)}
    />
  ) : null;
}

interface Loaded {
  from: Pick<SpecSource, "url" | "file">;
  text: string;
}

function Dialog({
  collection,
  onClose,
}: {
  collection: CollectionFolder;
  onClose: () => void;
}) {
  const { source } = collection;
  const fetchDocument = useAppStore((s) => s.fetchDocument);
  const replaceCollection = useAppStore((s) => s.replaceCollection);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState(source?.url ?? "");
  const [fetching, setFetching] = useState(!!source?.url);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Ticks that differ from what is suggested.
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState<string[] | null>(null);
  /** The latest read; an earlier one that ends after it is ignored. */
  const reading = useRef(0);

  const read = useCallback(
    async (from: Loaded["from"], text: () => Promise<string>) => {
      const turn = ++reading.current;
      try {
        const next = { from, text: await text() };
        if (turn === reading.current) {
          setLoaded(next);
          setError(null);
        }
      } catch (err) {
        if (turn === reading.current) {
          setLoaded(null);
          setError((err as Error).message);
        }
      } finally {
        if (turn === reading.current) setFetching(false);
      }
    },
    [],
  );

  const { id } = collection;
  const specUrl = source?.url;
  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
    if (specUrl)
      queueMicrotask(
        () => void read({ url: specUrl }, () => fetchDocument(specUrl, id)),
      );
    // Only on opening: syncing itself changes the source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const readUrl = () => {
    const from = url.trim();
    if (!from) return;
    setFetching(true);
    void read({ url: from }, () => fetchDocument(from, id));
  };

  const readFile = (file: File) => {
    void read({ file: file.name }, async () => {
      if (file.size > MAX_IMPORT_BYTES)
        throw new Error(
          `${file.name} is too big (the limit is ${MAX_IMPORT_BYTES / 1024 / 1024} MB).`,
        );
      return file.text();
    });
  };

  const schemaAssertions = source?.schemaAssertions;
  const parsed = useMemo(() => {
    if (!loaded) return null;
    try {
      const spec = prepareImport(loaded.text, loaded.from.file, {
        schemaAssertions,
      });
      return spec.format === "openapi"
        ? { spec }
        : { error: "This isn't an OpenAPI or Swagger document." };
    } catch (err) {
      return { error: (err as Error).message };
    }
  }, [loaded, schemaAssertions]);
  const spec = parsed?.spec;
  const plan = useMemo(
    () => (spec ? planSync(collection, spec) : null),
    [collection, spec],
  );
  const problem = error ?? parsed?.error;

  const chosen = useMemo(() => {
    const out = plan ? defaultChoice(plan) : new Set<string>();
    for (const item of toggled) if (!out.delete(item)) out.add(item);
    return out;
  }, [plan, toggled]);

  const toggle = (item: string) =>
    setToggled((prev) => {
      const next = new Set(prev);
      if (!next.delete(item)) next.add(item);
      return next;
    });

  const unsaved = useMemo(() => {
    const s = useAppStore.getState();
    return new Set(
      selectTabs(s)
        .filter((t) => isTabDirty(t, s.collections))
        .map((t) => t.draft.savedId),
    );
  }, []);

  const apply = () => {
    if (!plan || !spec || !loaded) return;
    const s = useAppStore.getState();
    const known = layeredVariableMap(
      variableLayers({
        globals: s.globals,
        collections: s.collections,
        environment: selectActiveEnvironment(s),
        nodeId: id,
      }),
    );
    const missing = missingVariables(
      plan,
      chosen,
      spec.environment.variables,
      (name) => Object.hasOwn(known, name),
    );
    replaceCollection(
      applySync(collection, plan, chosen, {
        ...spec.collection.source!,
        ...loaded.from,
      }),
    );
    const n = (list: { id: string }[]) =>
      list.filter((x) => chosen.has(x.id)).length;
    setDone([
      `Added ${plural(n(plan.added), "request")}, updated ${n(plan.changed)} and removed ${n(plan.removed)}.`,
      ...(missing.length
        ? [
            `Set ${missing.map((m) => `{{${m}}}`).join(", ")} in your environment: the spec's new requests use ${missing.length === 1 ? "it" : "them"}.`,
          ]
        : []),
    ]);
  };

  const groups = plan
    ? [
        {
          title: "Added",
          items: plan.added.map((a) => ({
            ...a,
            lines: a.known ? ["Not in this collection any more"] : [],
          })),
        },
        {
          title: "Changed",
          items: plan.changed.map((c) => ({
            ...c,
            lines: [
              ...c.changes,
              ...c.notes,
              ...(unsaved.has(c.id)
                ? [
                    "Open in a tab with unsaved edits: saving that tab undoes this update.",
                  ]
                : []),
            ],
          })),
        },
        {
          title: "Removed",
          items: plan.removed.map((r) => ({
            ...r,
            lines: ["Gone from the spec. Tick to delete the request."],
          })),
        },
      ].filter((g) => g.items.length)
    : [];

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => e.target === dialogRef.current && onClose()}
      aria-label={`Sync ${collection.name} with its spec`}
      className="m-auto w-[min(40rem,92vw)] rounded-xl border border-line bg-raised p-0 text-fg shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex max-h-[85vh] flex-col gap-3 p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">
            Sync &ldquo;{collection.name}&rdquo; with its spec
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 hover:bg-hover"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {done ? (
          <>
            <div
              role="status"
              className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm"
            >
              {done.map((l, i) => (
                <p key={i}>{l}</p>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                autoFocus
                onClick={onClose}
                className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
              >
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                readUrl();
              }}
            >
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                aria-label="Spec URL"
                placeholder="https://api.example.com/openapi.json"
                spellCheck={false}
                className="min-w-0 flex-1 rounded-md border border-line-strong bg-transparent px-2 py-1.5 font-mono text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
              />
              <button
                type="submit"
                disabled={!url.trim() || fetching}
                className="rounded-md border border-line-strong px-3 py-1 text-sm hover:bg-hover disabled:opacity-50"
              >
                {fetching ? "Fetching…" : "Fetch"}
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="rounded-md border border-line-strong px-3 py-1 text-sm hover:bg-hover"
              >
                Choose a file
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".json,.yaml,.yml,application/json"
                aria-label="Spec file"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) readFile(f);
                  e.target.value = "";
                }}
              />
            </form>
            {!loaded && !problem && !fetching && (
              <p className="text-xs text-muted">
                {source?.file
                  ? `This collection came from ${source.file}. Choose the new version of the file, or give the spec's URL.`
                  : "Give the spec's URL or choose its file. Requests are matched by method and path."}
              </p>
            )}

            {problem && (
              <p
                role="alert"
                className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm"
              >
                {problem}
              </p>
            )}

            {plan && (
              <div
                role="region"
                aria-label="Spec changes"
                className="flex min-h-0 flex-col gap-3 overflow-auto text-sm"
              >
                {!groups.length && <p>The collection matches the spec.</p>}
                {groups.map((g) => (
                  <fieldset key={g.title}>
                    <legend className="mb-1 font-medium">
                      {g.title} ({g.items.length})
                    </legend>
                    <ul className="flex flex-col gap-1">
                      {g.items.map((item) => (
                        <li key={item.id}>
                          <label className="flex gap-2 rounded px-1 py-0.5 hover:bg-hover">
                            <input
                              type="checkbox"
                              className="mt-1 self-start accent-brand-500"
                              checked={chosen.has(item.id)}
                              onChange={() => toggle(item.id)}
                            />
                            <span className="min-w-0">
                              <span className="font-medium">{item.name}</span>{" "}
                              <span className="font-mono text-xs break-all text-muted">
                                {item.operation}
                              </span>
                              {item.lines.map((line, i) => (
                                <span
                                  key={i}
                                  className="block text-xs text-fg-soft"
                                >
                                  {line}
                                </span>
                              ))}
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </fieldset>
                ))}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md px-3 py-1.5 text-sm text-fg-soft hover:bg-hover"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!plan || !!problem}
                onClick={apply}
                className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                Update collection
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
