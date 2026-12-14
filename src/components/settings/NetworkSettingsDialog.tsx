"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import {
  type ClientCert,
  DEFAULT_NO_PROXY,
  type ProxyMode,
  type PublicSettings,
  type SettingsUpdate,
} from "@/lib/networkSettings";
import { uid } from "@/lib/utils";

const input =
  "w-full min-w-0 rounded-md border border-line-strong bg-transparent px-2.5 py-1.5 font-mono text-xs outline-none placeholder:text-subtle focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20";

type CertForm = PublicSettings["clientCerts"][number] & {
  /** Set once typed; unset keeps the saved one. */
  passphrase?: string;
};
type Form = Omit<PublicSettings, "proxy" | "clientCerts"> & {
  proxy: PublicSettings["proxy"] & { password?: string };
  clientCerts: CertForm[];
};

const MODES: { value: ProxyMode; label: string }[] = [
  { value: "none", label: "Connect directly" },
  {
    value: "env",
    label: "Use HTTPS_PROXY, HTTP_PROXY and NO_PROXY from the server",
  },
  { value: "custom", label: "Use this proxy" },
];

/** Proxy, client certificates and CA for the server's connections (#59). */
export default function NetworkSettingsDialog({
  onClose,
}: {
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    let current = true;
    void (async () => {
      try {
        const res = await fetch("/api/settings", { cache: "no-store" });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error);
        if (current) setForm(json as Form);
      } catch (err) {
        if (current)
          setError(`Couldn't load the settings: ${(err as Error).message}`);
      }
    })();
    return () => {
      current = false;
    };
  }, []);

  const save = async () => {
    if (!form) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form satisfies SettingsUpdate),
      });
      if (!res.ok) throw new Error((await res.json()).error);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  const setProxy = (patch: Partial<Form["proxy"]>) =>
    setForm((f) => f && { ...f, proxy: { ...f.proxy, ...patch } });
  const setCert = (id: string, patch: Partial<CertForm>) =>
    setForm(
      (f) =>
        f && {
          ...f,
          clientCerts: f.clientCerts.map((c) =>
            c.id === id ? { ...c, ...patch } : c,
          ),
        },
    );
  const addCert = () => {
    const cert: ClientCert = {
      id: uid(),
      enabled: true,
      host: "",
      type: "pem",
      certFile: "",
      keyFile: "",
      pfxFile: "",
      passphrase: "",
    };
    setForm(
      (f) =>
        f && {
          ...f,
          clientCerts: [...f.clientCerts, { ...cert, hasPassphrase: false }],
        },
    );
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label="Network settings"
      className="m-auto max-h-[85vh] w-[min(40rem,92vw)] rounded-xl border border-line bg-raised p-0 text-fg shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      <form
        className="flex flex-col gap-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Network settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 hover:bg-hover"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="text-xs text-muted">
          How the Echoyard server reaches APIs. These are saved on the server,
          for every request. File paths are read there, not in your browser.
        </p>

        {form && (
          <>
            <fieldset className="flex flex-col gap-2 rounded-md border border-line p-3 text-sm">
              <legend className="px-1 font-medium">Proxy</legend>
              {MODES.map((m) => (
                <label key={m.value} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="proxy-mode"
                    checked={form.proxy.mode === m.value}
                    onChange={() => setProxy({ mode: m.value })}
                    className="accent-brand-500"
                  />
                  {m.label}
                </label>
              ))}
              {form.proxy.mode === "custom" && (
                <div className="mt-1 flex flex-col gap-2">
                  <input
                    value={form.proxy.url}
                    onChange={(e) => setProxy({ url: e.target.value })}
                    placeholder="http://proxy.local:8080"
                    aria-label="Proxy URL"
                    className={input}
                  />
                  <div className="flex gap-2">
                    <input
                      value={form.proxy.username}
                      onChange={(e) => setProxy({ username: e.target.value })}
                      placeholder="Username (optional)"
                      aria-label="Proxy username"
                      autoComplete="off"
                      className={input}
                    />
                    <input
                      type="password"
                      value={form.proxy.password ?? ""}
                      onChange={(e) => setProxy({ password: e.target.value })}
                      placeholder={
                        form.proxy.hasPassword &&
                        form.proxy.password === undefined
                          ? "Saved (type to replace)"
                          : "Password"
                      }
                      aria-label="Proxy password"
                      autoComplete="new-password"
                      className={input}
                    />
                    {form.proxy.hasPassword &&
                      form.proxy.password === undefined && (
                        <button
                          type="button"
                          onClick={() => setProxy({ password: "" })}
                          className="shrink-0 rounded-md border border-line-strong px-2 text-xs hover:bg-hover"
                        >
                          Forget
                        </button>
                      )}
                  </div>
                  <label className="flex flex-col gap-1 text-xs text-muted">
                    No proxy for these hosts (subdomains included)
                    <input
                      value={form.proxy.noProxy}
                      onChange={(e) => setProxy({ noProxy: e.target.value })}
                      placeholder={DEFAULT_NO_PROXY}
                      aria-label="No proxy for"
                      className={input}
                    />
                  </label>
                </div>
              )}
              {form.proxy.mode === "env" && (
                <p className="text-xs text-muted">
                  Read from the environment Echoyard was started in. Requests to
                  this computer always go direct.
                </p>
              )}
            </fieldset>

            <fieldset className="flex flex-col gap-2 rounded-md border border-line p-3 text-sm">
              <legend className="px-1 font-medium">
                Certificate authority
              </legend>
              <input
                value={form.caFile}
                onChange={(e) => setForm({ ...form, caFile: e.target.value })}
                placeholder="/path/to/ca.pem"
                aria-label="CA file"
                className={input}
              />
              <p className="text-xs text-muted">
                A PEM file of extra authorities to trust, such as your
                company&apos;s, on top of the usual ones.
              </p>
            </fieldset>

            <fieldset className="flex flex-col gap-3 rounded-md border border-line p-3 text-sm">
              <legend className="px-1 font-medium">Client certificates</legend>
              {form.clientCerts.map((c, i) => {
                const n = `Certificate ${i + 1}`;
                const file = (
                  key: "certFile" | "keyFile" | "pfxFile",
                  label: string,
                ) => (
                  <input
                    value={c[key]}
                    onChange={(e) => setCert(c.id, { [key]: e.target.value })}
                    placeholder={`Path to the ${label}`}
                    aria-label={`${n} ${label}`}
                    className={input}
                  />
                );
                return (
                  <div
                    key={c.id}
                    className="flex flex-col gap-2 border-b border-line pb-3 last:border-0 last:pb-0"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={c.enabled}
                        onChange={(e) =>
                          setCert(c.id, { enabled: e.target.checked })
                        }
                        aria-label={`${n} enabled`}
                        className="accent-brand-500"
                      />
                      <input
                        value={c.host}
                        onChange={(e) =>
                          setCert(c.id, { host: e.target.value })
                        }
                        placeholder="Host, e.g. api.example.com or *.example.com:8443"
                        aria-label={`${n} host`}
                        className={input}
                      />
                      <select
                        value={c.type}
                        onChange={(e) =>
                          setCert(c.id, {
                            type: e.target.value as "pem" | "pfx",
                          })
                        }
                        aria-label={`${n} format`}
                        className="rounded-md border border-line-strong bg-transparent px-2 py-1.5 text-xs"
                      >
                        <option value="pem">PEM</option>
                        <option value="pfx">PFX</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            clientCerts: form.clientCerts.filter(
                              (x) => x.id !== c.id,
                            ),
                          })
                        }
                        aria-label={`Remove ${n.toLowerCase()}`}
                        className="rounded p-1 text-subtle hover:text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {c.type === "pem" ? (
                      <>
                        {file("certFile", "certificate file")}
                        {file("keyFile", "key file")}
                      </>
                    ) : (
                      file("pfxFile", "PFX file")
                    )}
                    <input
                      type="password"
                      value={c.passphrase ?? ""}
                      onChange={(e) =>
                        setCert(c.id, { passphrase: e.target.value })
                      }
                      placeholder={
                        c.hasPassphrase && c.passphrase === undefined
                          ? "Passphrase saved (type to replace)"
                          : "Passphrase (if it has one)"
                      }
                      aria-label={`${n} passphrase`}
                      autoComplete="new-password"
                      className={input}
                    />
                  </div>
                );
              })}
              <button
                type="button"
                onClick={addCert}
                className="flex items-center justify-center gap-1.5 rounded-md border border-dashed border-line-strong py-1.5 text-fg-soft hover:bg-hover"
              >
                <Plus className="h-4 w-4" />
                Add client certificate
              </button>
            </fieldset>
          </>
        )}

        {error && (
          <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
            {error}
          </p>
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
            disabled={!form || saving}
            className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
