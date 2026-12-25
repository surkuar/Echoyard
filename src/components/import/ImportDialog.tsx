"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FileUp, X } from "lucide-react";
import {
  describeImport,
  IMPORT_ACCEPT,
  type ImportPlan,
  MAX_IMPORT_BYTES,
  prepareImport,
} from "@/lib/formats/detect";
import { countNodes } from "@/lib/formats/backup";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

type Source = "file" | "url" | "paste";

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * Import a file, a URL or pasted text: Postman collections and environments, Echoyard
 * backups and cURL commands. The format is detected, and a preview shows what
 * will be added before anything is.
 */
export default function ImportDialog({
  onClose,
  title = "Import",
}: {
  onClose: () => void;
  title?: string;
}) {
  const importCollection = useAppStore((s) => s.importCollection);
  const importEnvironment = useAppStore((s) => s.importEnvironment);
  const restoreBackup = useAppStore((s) => s.restoreBackup);
  const openDraft = useAppStore((s) => s.openDraft);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [source, setSource] = useState<Source>("file");
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [pasted, setPasted] = useState("");
  const fetchDocument = useAppStore((s) => s.fetchDocument);
  const [url, setUrl] = useState("");
  const [fetching, setFetching] = useState(false);
  const [fetched, setFetched] = useState<{
    url: string;
    text?: string;
    error?: string;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [done, setDone] = useState<string[] | null>(null);
  const [schemaAssertions, setSchemaAssertions] = useState(false);

  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
  }, []);

  const preview = useMemo((): {
    plan?: ImportPlan;
    error?: string;
  } | null => {
    if (source === "file" && fileError) return { error: fileError };
    if (source === "url" && fetched?.error) return { error: fetched.error };
    const text = { file: file?.text, url: fetched?.text, paste: pasted }[
      source
    ];
    if (!text?.trim()) return null;
    try {
      const name = source === "file" ? file?.name : "";
      const plan = prepareImport(text, name, { schemaAssertions });
      // So that Sync with spec can read it again.
      if (source === "url" && fetched && plan.format === "openapi")
        plan.collection.source = {
          ...plan.collection.source!,
          url: fetched.url,
        };
      return { plan };
    } catch (err) {
      return { error: (err as Error).message };
    }
  }, [source, file, fileError, fetched, pasted, schemaAssertions]);

  const readFile = async (f: File) => {
    setFile(null);
    setFileError(null);
    if (f.size > MAX_IMPORT_BYTES) {
      setFileError(
        `${f.name} is too big to import (the limit is ${MAX_IMPORT_BYTES / 1024 / 1024} MB).`,
      );
      return;
    }
    try {
      setFile({ name: f.name, text: await f.text() });
    } catch (err) {
      setFileError(`Couldn't read ${f.name}: ${(err as Error).message}`);
    }
  };

  const readUrl = async () => {
    const from = url.trim();
    if (!from || fetching) return;
    setFetching(true);
    try {
      setFetched({ url: from, text: await fetchDocument(from) });
    } catch (err) {
      setFetched({ url: from, error: (err as Error).message });
    } finally {
      setFetching(false);
    }
  };

  const runImport = (plan: ImportPlan) => {
    const lines: string[] = [];
    switch (plan.format) {
      case "curl":
        openDraft(plan.request);
        onClose();
        return;
      case "postman-collection": {
        importCollection(plan.collection);
        const { requests } = countNodes([plan.collection]);
        lines.push(
          `Imported "${plan.collection.name}" with ${plural(requests, "request")}.`,
        );
        const variables = plan.collection.variables?.length;
        if (variables)
          lines.push(
            `It has ${plural(variables, "collection variable")}: see Variables… in its menu.`,
          );
        break;
      }
      case "openapi": {
        importCollection(plan.collection);
        const { requests } = countNodes([plan.collection]);
        lines.push(
          `Imported "${plan.collection.name}" with ${plural(requests, "request")}.`,
        );
        const env = importEnvironment(
          plan.environment.name,
          plan.environment.variables,
        );
        lines.push(
          `Its server and placeholders were added as the environment "${env.name}"${env.activated ? ", now active" : ". Select it to use them"}.`,
        );
        break;
      }
      case "har": {
        importCollection(plan.collection);
        const { requests } = countNodes([plan.collection]);
        lines.push(
          `Imported "${plan.collection.name}" with ${plural(requests, "request")}, a folder per host.`,
        );
        break;
      }
      case "insomnia": {
        for (const c of plan.collections) {
          importCollection(c);
          const { requests } = countNodes([c]);
          lines.push(
            `Imported "${c.name}" with ${plural(requests, "request")}.`,
          );
        }
        for (const e of plan.environments) {
          const env = importEnvironment(e.name, e.variables);
          lines.push(
            `Added the environment "${env.name}"${env.activated ? ", now active" : ""}.`,
          );
        }
        break;
      }
      case "postman-environment": {
        const env = importEnvironment(
          plan.environment.name,
          plan.environment.variables,
        );
        lines.push(
          `Added the environment "${env.name}" with ${plural(plan.environment.variables.length, "variable")}${env.activated ? ", now active" : ""}.`,
        );
        break;
      }
      case "echoyard-backup": {
        const added = restoreBackup(plan.backup);
        if (added.globals)
          lines.push(`Restored ${plural(added.globals, "global variable")}.`);
        lines.push(
          `Restored ${plural(added.collections, "collection")}, ${plural(added.environments, "environment")}, ${plural(added.history, "history entry", "history entries")} and ${plural(added.mockServers, "mock server")}.`,
          "Nothing you already had was changed or removed.",
        );
        break;
      }
    }
    setDone([...lines, ...plan.warnings]);
  };

  const plan = preview?.plan;
  const action =
    plan?.format === "curl"
      ? "Open request"
      : plan?.format === "echoyard-backup"
        ? "Restore"
        : "Import";

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => e.target === dialogRef.current && onClose()}
      aria-label={title}
      className="m-auto w-[min(36rem,92vw)] rounded-xl border border-line bg-raised p-0 text-fg shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">{title}</h2>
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
            <div
              role="tablist"
              aria-label="Import from"
              className="flex self-start rounded-md bg-hover p-0.5 text-sm"
            >
              {(
                [
                  ["file", "File"],
                  ["url", "URL"],
                  ["paste", "Paste text or cURL"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={source === id}
                  onClick={() => setSource(id)}
                  className={cn(
                    "rounded px-3 py-1",
                    source === id
                      ? "bg-thumb font-medium text-fg shadow-sm"
                      : "text-muted hover:text-fg",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {source === "file" ? (
              <div
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes("Files")) return;
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const f = e.dataTransfer.files[0];
                  if (f) void readFile(f);
                }}
                className={cn(
                  "flex flex-col items-center gap-2 rounded-md border-2 border-dashed px-4 py-6 text-center text-sm",
                  dragging
                    ? "border-brand-500 bg-brand-500/5"
                    : "border-line-strong",
                )}
              >
                <FileUp className="h-6 w-6 text-subtle" />
                <p>
                  {file ? (
                    <span className="font-medium">{file.name}</span>
                  ) : (
                    "Drop a file here, or"
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="rounded-md border border-line-strong px-3 py-1 hover:bg-hover"
                >
                  {file ? "Choose another file" : "Choose a file"}
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept={IMPORT_ACCEPT}
                  aria-label="File to import"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void readFile(f);
                    e.target.value = "";
                  }}
                />
                <p className="text-xs text-muted">
                  Postman, Insomnia, OpenAPI and Swagger (.json, .yaml), HAR
                  files from browser dev tools, and Echoyard backups. Up to{" "}
                  {MAX_IMPORT_BYTES / 1024 / 1024} MB.
                </p>
              </div>
            ) : source === "url" ? (
              <form
                className="flex flex-col gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void readUrl();
                }}
              >
                <div className="flex gap-2">
                  <input
                    autoFocus
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      setFetched(null);
                    }}
                    aria-label="URL to import"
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
                </div>
                <p className="text-xs text-muted">
                  An OpenAPI spec imported from a URL can be read again later
                  with Sync with spec. The URL is saved as typed, so keep any
                  token in it as a {"{{variable}}"}.
                </p>
              </form>
            ) : (
              <textarea
                autoFocus
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                aria-label="Text to import"
                placeholder={
                  "Paste a cURL command, e.g. curl https://api.example.com/users -H 'Accept: application/json'\n\n…or a Postman, Insomnia, OpenAPI or Swagger export (JSON or YAML), a HAR file, or an Echoyard backup."
                }
                spellCheck={false}
                className="h-48 w-full resize-y rounded-md border border-line-strong bg-transparent p-2 font-mono text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
              />
            )}

            {preview && (
              <div
                role="status"
                aria-label="Import preview"
                className={cn(
                  "rounded-md border px-3 py-2 text-sm",
                  preview.error
                    ? "border-rose-500/40 bg-rose-500/10"
                    : "border-line bg-sunken",
                )}
              >
                {preview.error ? (
                  <p>{preview.error}</p>
                ) : (
                  plan && (
                    <>
                      <p>{describeImport(plan)}</p>
                      {plan.warnings.length > 0 && (
                        <ul className="mt-1 list-disc pl-5 text-xs text-fg-soft">
                          {plan.warnings.map((w, i) => (
                            <li key={i}>{w}</li>
                          ))}
                        </ul>
                      )}
                    </>
                  )
                )}
              </div>
            )}

            {preview?.plan?.format === "openapi" && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="accent-brand-500"
                  checked={schemaAssertions}
                  onChange={(e) => setSchemaAssertions(e.target.checked)}
                />
                Add assertions that check responses against their schemas
              </label>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md px-3 py-1.5 text-sm text-fg-soft hover:bg-hover"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!plan}
                onClick={() => plan && runImport(plan)}
                className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {action}
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
