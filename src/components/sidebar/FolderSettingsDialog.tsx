"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { findNode, findPath } from "@/lib/tree";
import type {
  AuthConfig,
  CollectionFolder,
  KeyValue,
  Scripts,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import AuthFields from "@/components/request/AuthFields";
import ScriptsEditor from "@/components/request/ScriptsEditor";
import DocsEditor from "@/components/ui/DocsEditor";
import KeyValueEditor from "@/components/ui/KeyValueEditor";
import { useVariables } from "@/components/ui/useVariables";

const TABS = [
  { id: "auth", label: "Auth" },
  { id: "variables", label: "Variables" },
  { id: "scripts", label: "Scripts" },
  { id: "docs", label: "Docs" },
] as const;

/**
 * A folder's or collection's settings: the auth it gives its Inherit requests
 * (#54), the variables its requests see (#55) and the scripts run around them
 * (#47).
 */
export default function FolderSettingsDialog() {
  const id = useAppStore((s) => s.folderAuthId);
  const close = useAppStore((s) => s.editFolderAuth);
  const collections = useAppStore((s) => s.collections);
  const node = id ? findNode(collections, id) : undefined;
  const folder = node?.type === "folder" ? node : undefined;
  return folder ? (
    <Dialog
      key={folder.id}
      folder={folder}
      isCollection={findPath(collections, folder.id)?.length === 0}
      onClose={() => close(null)}
    />
  ) : null;
}

function Dialog({
  folder,
  isCollection,
  onClose,
}: {
  folder: CollectionFolder;
  isCollection: boolean;
  onClose: () => void;
}) {
  const setFolderAuth = useAppStore((s) => s.setFolderAuth);
  const setFolderVariables = useAppStore((s) => s.setFolderVariables);
  const [tab, setTab] = useState(
    () => useAppStore.getState().folderSettingsTab,
  );
  const [variables, setVariables] = useState<KeyValue[]>(() =>
    structuredClone(folder.variables ?? []),
  );
  const inScope = useVariables(folder.id);
  const setFolderScripts = useAppStore((s) => s.setFolderScripts);
  const [scripts, setScripts] = useState<Scripts>(() => folder.scripts ?? {});
  const setFolderDocs = useAppStore((s) => s.setFolderDocs);
  const [docs, setDocs] = useState(folder.docs ?? "");
  const ref = useRef<HTMLDialogElement>(null);
  const [auth, setAuth] = useState<AuthConfig>(
    () =>
      structuredClone(folder.auth) ??
      (isCollection ? { type: "none" } : { type: "inherit" }),
  );

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const kind = isCollection ? "collection" : "folder";
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={`${TABS.find((t) => t.id === tab)!.label} for ${folder.name}`}
      className="m-auto w-[min(34rem,92vw)] rounded-xl border border-line bg-raised p-0 text-fg shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      <form
        method="dialog"
        className="flex flex-col gap-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setFolderAuth(folder.id, auth);
          setFolderVariables(folder.id, variables);
          setFolderScripts(folder.id, scripts);
          setFolderDocs(folder.id, docs);
          onClose();
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">
            {isCollection ? "Collection" : "Folder"} &ldquo;{folder.name}&rdquo;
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
        <div role="tablist" className="flex gap-4 border-b border-line">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "-mb-px border-b-2 pb-1.5 text-sm",
                tab === t.id
                  ? "border-brand-500 font-medium"
                  : "border-transparent text-muted hover:text-fg",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab === "auth" ? (
          <>
            <p className="text-sm text-muted">
              Requests in this {kind} whose auth is set to Inherit use this,
              unless a folder closer to them sets its own.
            </p>
            <AuthFields
              auth={auth}
              variables={inScope}
              scopeId={folder.id}
              onChange={setAuth}
              stashKey={folder.id}
              types={
                isCollection
                  ? [
                      "none",
                      "bearer",
                      "basic",
                      "digest",
                      "apikey",
                      "awsv4",
                      "oauth1",
                      "ntlm",
                      "oauth2",
                    ]
                  : [
                      "inherit",
                      "none",
                      "bearer",
                      "basic",
                      "digest",
                      "apikey",
                      "awsv4",
                      "oauth1",
                      "ntlm",
                      "oauth2",
                    ]
              }
            >
              {auth.type === "inherit" && (
                <p className="text-sm text-muted">
                  This folder passes on the auth of the folder or collection it
                  is in.
                </p>
              )}
              {auth.type === "none" && (
                <p className="text-sm text-muted">
                  Requests that inherit from this {kind} are sent without auth.
                </p>
              )}
            </AuthFields>
          </>
        ) : tab === "variables" ? (
          <>
            <p className="text-sm text-muted">
              Use these as {"{{name}}"} in requests in this {kind}.{" "}
              {isCollection
                ? "The active environment, folders and requests override them."
                : "They override the collection, the environment and outer folders."}
            </p>
            <div className="max-h-[45vh] overflow-auto">
              <KeyValueEditor
                secrets
                label="Variables"
                keyPlaceholder="Variable"
                valuePlaceholder="Value"
                rows={variables}
                onChange={setVariables}
              />
            </div>
          </>
        ) : tab === "docs" ? (
          <div className="h-[45vh]">
            <DocsEditor value={docs} onChange={setDocs} />
          </div>
        ) : (
          <>
            <p className="text-sm text-muted">
              Run around every request in this {kind}, before the request&apos;s
              own scripts.
            </p>
            <div className="h-[45vh]">
              <ScriptsEditor scripts={scripts} onChange={setScripts} />
            </div>
          </>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-sm hover:bg-hover"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
          >
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
