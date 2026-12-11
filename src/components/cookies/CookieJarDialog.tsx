"use client";

import { useEffect, useRef, useState } from "react";
import { Trash2, X } from "lucide-react";
import { newCookie, type StoredCookie } from "@/lib/cookieJar";
import { useAppStore } from "@/store/useAppStore";

const input =
  "w-full min-w-0 rounded-md border border-line-strong bg-transparent px-2 py-1 font-mono text-xs outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20";

const expiry = (c: StoredCookie) =>
  c.expires === undefined ? "Session" : new Date(c.expires).toLocaleString();

/** View, edit, add and delete the cookies in the jar (#25). */
export default function CookieJarDialog() {
  const open = useAppStore((s) => s.cookieManagerOpen);
  const setOpen = useAppStore((s) => s.openCookieManager);
  return open ? <Dialog onClose={() => setOpen(false)} /> : null;
}

function Dialog({ onClose }: { onClose: () => void }) {
  const jar = useAppStore((s) => s.cookieJar);
  const setJar = useAppStore((s) => s.setCookieJar);
  const ref = useRef<HTMLDialogElement>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [draft, setDraft] = useState({
    domain: "",
    name: "",
    value: "",
    path: "/",
  });

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const update = (id: string, patch: Partial<StoredCookie>) =>
    setJar(jar.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const remove = (keep: (c: StoredCookie) => boolean) =>
    setJar(jar.filter(keep));

  const domains = [...new Set(jar.map((c) => c.domain))].sort();

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label="Cookies"
      className="m-auto w-[min(52rem,94vw)] rounded-xl border border-line bg-raised p-0 text-fg shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex max-h-[80vh] flex-col gap-3 p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Cookies</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 hover:bg-hover"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="text-sm text-muted">
          Cookies that responses set are kept here and sent with later requests
          to the same domain and path, unless the request has its own Cookie
          header or turns this off in its Settings tab. They are stored in this
          browser&apos;s localStorage and aren&apos;t included in backups.
        </p>

        <div className="min-h-0 flex-1 overflow-auto rounded-md border border-line">
          {jar.length === 0 ? (
            <p className="p-4 text-sm text-muted">
              No cookies yet. They appear here after a response sets one.
            </p>
          ) : (
            domains.map((domain) => (
              <section key={domain} aria-label={`Cookies for ${domain}`}>
                <div className="sticky top-0 flex items-center justify-between border-b border-line bg-sunken px-3 py-1.5">
                  <h3 className="font-mono text-xs font-semibold">{domain}</h3>
                  <button
                    type="button"
                    onClick={() => remove((c) => c.domain !== domain)}
                    className="text-xs text-muted hover:text-rose-600"
                  >
                    Delete all for {domain}
                  </button>
                </div>
                <table className="w-full text-xs">
                  <thead className="text-left text-muted">
                    <tr>
                      {["Name", "Value", "Path", "Expires", "Flags", ""].map(
                        (h) => (
                          <th key={h} className="px-3 py-1 font-medium">
                            {h}
                          </th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {jar
                      .filter((c) => c.domain === domain)
                      .map((c) => (
                        <tr key={c.id} className="border-t border-line-faint">
                          <td className="px-3 py-1 font-mono">{c.name}</td>
                          <td className="w-1/2 px-3 py-1">
                            <input
                              value={c.value}
                              onChange={(e) =>
                                update(c.id, { value: e.target.value })
                              }
                              aria-label={`Value of ${c.name} for ${domain}`}
                              className={input}
                            />
                          </td>
                          <td className="px-3 py-1 font-mono">{c.path}</td>
                          <td className="px-3 py-1 whitespace-nowrap">
                            {expiry(c)}
                          </td>
                          <td className="px-3 py-1 whitespace-nowrap text-muted">
                            {[
                              c.hostOnly ? "Host only" : "",
                              c.secure ? "Secure" : "",
                              c.httpOnly ? "HttpOnly" : "",
                            ]
                              .filter(Boolean)
                              .join(", ")}
                          </td>
                          <td className="px-2 py-1 text-right">
                            <button
                              type="button"
                              onClick={() => remove((x) => x.id !== c.id)}
                              aria-label={`Delete ${c.name} for ${domain}`}
                              className="rounded p-1 text-muted hover:bg-hover hover:text-rose-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </section>
            ))
          )}
        </div>

        <form
          aria-label="Add a cookie"
          className="grid grid-cols-[1fr_1fr_1fr_6rem_auto] items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.domain.trim() || !draft.name.trim()) return;
            const added = newCookie(
              draft.domain,
              draft.name.trim(),
              draft.value,
              draft.path.trim() || "/",
            );
            setJar([
              ...jar.filter(
                (c) =>
                  !(
                    c.name === added.name &&
                    c.domain === added.domain &&
                    c.path === added.path
                  ),
              ),
              added,
            ]);
            setDraft({ ...draft, name: "", value: "" });
          }}
        >
          {(["domain", "name", "value", "path"] as const).map((k) => (
            <label key={k} className="flex flex-col gap-1 text-xs text-muted">
              {k[0].toUpperCase() + k.slice(1)}
              <input
                value={draft[k]}
                onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                aria-label={`New cookie ${k}`}
                placeholder={
                  k === "domain" ? "api.example.com" : k === "path" ? "/" : ""
                }
                className={input}
              />
            </label>
          ))}
          <button
            type="submit"
            className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
          >
            Add cookie
          </button>
        </form>

        <div className="flex justify-between">
          <button
            type="button"
            disabled={jar.length === 0}
            onClick={() => {
              if (!confirmClear) return setConfirmClear(true);
              setJar([]);
              setConfirmClear(false);
            }}
            className="rounded-md px-3 py-1.5 text-sm text-rose-600 hover:bg-hover disabled:opacity-40 dark:text-rose-400"
          >
            {confirmClear ? "Click again to delete every cookie" : "Clear all"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-sm hover:bg-hover"
          >
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
