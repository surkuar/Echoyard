"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  isExpired,
  resolveOAuth,
  tokenKey,
  type OAuthToken,
} from "@/lib/oauth2";
import type { OAuth2Auth } from "@/lib/types";
import type { VariableMap } from "@/lib/variables";
import VariableInput from "@/components/ui/VariableInput";
import { useVariables } from "@/components/ui/useVariables";
import { useAppStore } from "@/store/useAppStore";

const GRANTS: Record<OAuth2Auth["grant"], string> = {
  client_credentials: "Client credentials",
  password: "Password",
  authorization_code: "Authorization code (PKCE)",
};

type TextField =
  | "authUrl"
  | "tokenUrl"
  | "clientId"
  | "clientSecret"
  | "scope"
  | "audience"
  | "username"
  | "password";

interface FieldSpec {
  field: TextField;
  label: string;
  hidden?: boolean;
  placeholder?: string;
  only?: OAuth2Auth["grant"];
}

const FIELDS: FieldSpec[] = [
  { field: "authUrl", label: "Auth URL", only: "authorization_code" },
  { field: "tokenUrl", label: "Token URL" },
  { field: "clientId", label: "Client ID" },
  {
    field: "clientSecret",
    label: "Client secret",
    hidden: true,
    placeholder: "Leave empty for a public client",
  },
  { field: "username", label: "Username", only: "password" },
  { field: "password", label: "Password", hidden: true, only: "password" },
  { field: "scope", label: "Scope", placeholder: "read write" },
  { field: "audience", label: "Audience", placeholder: "Optional" },
];

const BUTTON =
  "rounded-md border border-line-strong px-2.5 py-1 text-sm hover:bg-hover disabled:opacity-50";

function describe(token: OAuthToken): string {
  const refresh = token.refreshToken ? " It can be refreshed." : "";
  if (token.expiresAt === undefined) return `Token ready.${refresh}`;
  const when = new Date(token.expiresAt).toLocaleString();
  return isExpired(token)
    ? `Token expired ${when}.${refresh}`
    : `Token valid until ${when}.${refresh}`;
}

/** The OAuth 2.0 fields of the Auth tab, and the token they give (#52). */
export default function OAuthFields({
  auth,
  onChange,
  variables,
  scopeId,
  inputClass,
  boxClass,
  renderField,
}: {
  auth: OAuth2Auth;
  onChange: (auth: OAuth2Auth) => void;
  /** For highlighting {{variables}}, secrets masked. */
  variables: VariableMap;
  /** The folder these settings are on; unset for the open request. */
  scopeId?: string;
  inputClass: string;
  boxClass: string;
  renderField: (label: string, children: ReactNode) => ReactNode;
}) {
  // The token is filed under the real values.
  const config = resolveOAuth(auth, useVariables(scopeId, "include"));
  const key = tokenKey(config);
  const token = useAppStore((s) => s.oauthTokens[key]);
  const getToken = useAppStore((s) => s.getOAuthToken);
  const clearToken = useAppStore((s) => s.clearOAuthToken);
  const [busy, setBusy] = useState<AbortController | null>(null);
  const [problem, setProblem] = useState<{ key: string; text: string }>();
  const [shown, setShown] = useState(false);
  const pending = useRef<AbortController | null>(null);
  // Leaving the tab gives up on a sign-in still open.
  useEffect(() => () => pending.current?.abort(), []);

  const start = async () => {
    const controller = new AbortController();
    pending.current = controller;
    setBusy(controller);
    setProblem(undefined);
    try {
      const { draft } = useAppStore.getState();
      await getToken(config, controller.signal, {
        insecure: !scopeId && draft.skipTlsVerify,
      });
    } catch (err) {
      if (!controller.signal.aborted)
        setProblem({ key, text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {renderField(
        "Grant type",
        <select
          value={auth.grant}
          onChange={(e) =>
            onChange({
              ...auth,
              grant: e.target.value as OAuth2Auth["grant"],
            })
          }
          aria-label="Grant type"
          className={inputClass + " font-sans"}
        >
          {Object.entries(GRANTS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>,
      )}
      {FIELDS.filter((f) => !f.only || f.only === auth.grant).map(
        ({ field, label, hidden, placeholder }) => (
          <div key={field} className="contents">
            {renderField(
              label,
              hidden ? (
                <input
                  type="password"
                  value={auth[field]}
                  onChange={(e) =>
                    onChange({ ...auth, [field]: e.target.value })
                  }
                  placeholder={placeholder}
                  aria-label={label}
                  autoComplete="new-password"
                  className={inputClass}
                />
              ) : (
                <VariableInput
                  value={auth[field]}
                  onChange={(value) => onChange({ ...auth, [field]: value })}
                  variables={variables}
                  placeholder={placeholder}
                  aria-label={label}
                  size="form"
                  className={boxClass}
                />
              ),
            )}
          </div>
        ),
      )}
      {renderField(
        "Client auth",
        <select
          value={auth.clientAuth}
          onChange={(e) =>
            onChange({
              ...auth,
              clientAuth: e.target.value as OAuth2Auth["clientAuth"],
            })
          }
          aria-label="Client authentication"
          className={inputClass + " font-sans"}
        >
          <option value="basic">As Basic auth header</option>
          <option value="body">In the request body</option>
        </select>,
      )}
      {auth.grant === "authorization_code" && (
        <p className="text-xs text-muted">
          Register{" "}
          <code className="break-all text-fg">
            {typeof window === "undefined" ? "" : window.location.origin}
            /oauth/callback
          </code>{" "}
          as a redirect URI with the server.
        </p>
      )}

      <div className="flex flex-col gap-2 rounded-md border border-line p-3">
        <p className="text-sm" aria-label="OAuth token status">
          {token ? describe(token) : "No token yet."}
        </p>
        {token && (
          <p className="font-mono text-xs break-all text-muted">
            {shown ? token.accessToken : "••••••••"}{" "}
            <button
              type="button"
              onClick={() => setShown((s) => !s)}
              className="font-sans underline"
            >
              {shown ? "Hide" : "Show"}
            </button>
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void start()}
            disabled={!!busy}
            className={BUTTON}
          >
            {busy ? "Waiting…" : token ? "Get a new token" : "Get token"}
          </button>
          {busy && (
            <button
              type="button"
              onClick={() => busy.abort()}
              className={BUTTON}
            >
              Cancel
            </button>
          )}
          {token && !busy && (
            <button
              type="button"
              onClick={() => clearToken(key)}
              className={BUTTON}
            >
              Clear token
            </button>
          )}
        </div>
        {problem?.key === key && (
          <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
            {problem.text}
          </p>
        )}
      </div>
      <p className="text-xs text-muted">
        {auth.grant === "authorization_code"
          ? "Sign in once with Get token; it is refreshed when you send, if the server allows."
          : "A token is fetched and refreshed as needed when you send."}{" "}
        Tokens stay in this browser and are never exported.
      </p>
    </>
  );
}
