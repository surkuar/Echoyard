"use client";

import type { ReactNode } from "react";
import { switchAuthType, type AuthStash } from "@/lib/auth";
import type { AuthConfig } from "@/lib/types";
import VariableInput from "@/components/ui/VariableInput";
import { useVariables } from "@/components/ui/useVariables";
import OAuthFields from "./OAuthFields";
import type { VariableMap } from "@/lib/variables";

/** A wrapper around VariableInput that looks like the other inputs. */
const variableBox =
  "flex rounded-md border border-line-strong focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/20";

const input =
  "w-full rounded-md border border-line-strong bg-transparent px-2.5 py-1.5 font-mono text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid grid-cols-[8rem_1fr] items-center gap-3 text-sm">
      <span className="text-muted">{label}</span>
      {children}
    </label>
  );
}

export const AUTH_LABELS: Record<AuthConfig["type"], string> = {
  inherit: "Inherit from parent",
  none: "No auth",
  bearer: "Bearer token",
  basic: "Basic auth",
  apikey: "API key",
  digest: "Digest auth",
  awsv4: "AWS Signature v4",
  oauth2: "OAuth 2.0",
  oauth1: "OAuth 1.0",
  ntlm: "NTLM",
};

const AWS_FIELDS = [
  { field: "accessKey", label: "Access key" },
  { field: "secretKey", label: "Secret key", hidden: true },
  {
    field: "sessionToken",
    label: "Session token",
    hidden: true,
    placeholder: "Only for temporary credentials",
  },
  { field: "region", label: "Region", placeholder: "us-east-1" },
  { field: "service", label: "Service", placeholder: "e.g. execute-api or s3" },
] as {
  field: "accessKey" | "secretKey" | "sessionToken" | "region" | "service";
  label: string;
  hidden?: boolean;
  placeholder?: string;
}[];

type OAuth1Text =
  | "consumerKey"
  | "consumerSecret"
  | "token"
  | "tokenSecret"
  | "callback"
  | "verifier"
  | "realm";

const OAUTH1_FIELDS: {
  field: OAuth1Text;
  label: string;
  hidden?: boolean;
  placeholder?: string;
}[] = [
  { field: "consumerKey", label: "Consumer key" },
  { field: "consumerSecret", label: "Consumer secret", hidden: true },
  { field: "token", label: "Access token", placeholder: "Optional" },
  {
    field: "tokenSecret",
    label: "Token secret",
    hidden: true,
    placeholder: "Optional",
  },
  { field: "callback", label: "Callback URL", placeholder: "Optional" },
  { field: "verifier", label: "Verifier", placeholder: "Optional" },
  { field: "realm", label: "Realm", placeholder: "Optional" },
];

type NtlmText = "username" | "password" | "domain" | "workstation";

const NTLM_FIELDS: {
  field: NtlmText;
  label: string;
  hidden?: boolean;
  placeholder?: string;
}[] = [
  { field: "username", label: "Username", placeholder: "user or DOMAIN\\user" },
  { field: "password", label: "Password", hidden: true },
  { field: "domain", label: "Domain", placeholder: "Optional" },
  { field: "workstation", label: "Workstation", placeholder: "Optional" },
];

/**
 * Values typed for other auth types, per request or folder, so switching
 * types and back doesn't lose them (#20). Kept in memory only: just the
 * selected type is saved and sent.
 */
const stashes = new Map<string, AuthStash>();

/**
 * The auth type picker and the fields for the chosen type. `children` is
 * shown under the picker when the type is Inherit or No auth.
 */
export default function AuthFields({
  auth,
  onChange,
  stashKey,
  types,
  variables,
  scopeId,
  children,
}: {
  auth: AuthConfig;
  onChange: (auth: AuthConfig) => void;
  /** Which request or folder these values belong to, for the stash. */
  stashKey: string;
  types: AuthConfig["type"][];
  /** What {{variables}} resolve to; default: what the open request sees. */
  variables?: VariableMap;
  /** The folder these settings are on; unset for the open request. */
  scopeId?: string;
  children?: ReactNode;
}) {
  const open = useVariables();
  const vars = variables ?? open;
  const set = onChange;

  return (
    <div className="flex max-w-xl flex-col gap-3">
      <Field label="Type">
        <select
          value={auth.type}
          onChange={(e) => {
            const switched = switchAuthType(
              auth,
              e.target.value as AuthConfig["type"],
              stashes.get(stashKey) ?? {},
            );
            stashes.set(stashKey, switched.stash);
            set(switched.auth);
          }}
          aria-label="Auth type"
          className={input + " font-sans"}
        >
          {types.map((t) => (
            <option key={t} value={t}>
              {AUTH_LABELS[t]}
            </option>
          ))}
        </select>
      </Field>

      {children}

      {auth.type === "bearer" && (
        <Field label="Token">
          <VariableInput
            value={auth.token}
            onChange={(token) => set({ ...auth, token })}
            variables={vars}
            placeholder="{{token}}"
            aria-label="Bearer token"
            size="form"
            className={variableBox}
          />
        </Field>
      )}

      {(auth.type === "basic" || auth.type === "digest") && (
        <>
          <Field label="Username">
            <VariableInput
              value={auth.username}
              onChange={(username) => set({ ...auth, username })}
              variables={vars}
              aria-label="Username"
              size="form"
              className={variableBox}
            />
          </Field>
          <Field label="Password">
            <input
              type="password"
              value={auth.password}
              onChange={(e) => set({ ...auth, password: e.target.value })}
              aria-label="Password"
              autoComplete="new-password"
              className={input}
            />
          </Field>
        </>
      )}

      {auth.type === "apikey" && (
        <>
          <Field label="Key">
            <VariableInput
              value={auth.key}
              onChange={(key) => set({ ...auth, key })}
              variables={vars}
              aria-label="API key name"
              size="form"
              className={variableBox}
            />
          </Field>
          <Field label="Value">
            <VariableInput
              value={auth.value}
              onChange={(value) => set({ ...auth, value })}
              variables={vars}
              placeholder="{{apiKey}}"
              aria-label="API key value"
              size="form"
              className={variableBox}
            />
          </Field>
          <Field label="Add to">
            <select
              value={auth.addTo}
              onChange={(e) =>
                set({ ...auth, addTo: e.target.value as "header" | "query" })
              }
              aria-label="Add API key to"
              className={input + " font-sans"}
            >
              <option value="header">Header</option>
              <option value="query">Query parameters</option>
            </select>
          </Field>
        </>
      )}

      {auth.type === "digest" && (
        <p className="text-xs text-muted">
          Sent without credentials first; Echoyard answers the server&apos;s
          Digest challenge and sends the request again.
        </p>
      )}

      {auth.type === "oauth2" && (
        <OAuthFields
          auth={auth}
          onChange={set}
          variables={vars}
          scopeId={scopeId}
          inputClass={input}
          boxClass={variableBox}
          renderField={(label, field) => <Field label={label}>{field}</Field>}
        />
      )}

      {auth.type === "awsv4" &&
        AWS_FIELDS.map(({ field, label, hidden, placeholder }) => (
          <Field key={field} label={label}>
            {hidden ? (
              <input
                type="password"
                value={auth[field]}
                onChange={(e) => set({ ...auth, [field]: e.target.value })}
                placeholder={placeholder}
                aria-label={label}
                autoComplete="new-password"
                className={input}
              />
            ) : (
              <VariableInput
                value={auth[field]}
                onChange={(value) => set({ ...auth, [field]: value })}
                variables={vars}
                placeholder={placeholder}
                aria-label={label}
                size="form"
                className={variableBox}
              />
            )}
          </Field>
        ))}

      {auth.type === "oauth1" && (
        <>
          {OAUTH1_FIELDS.map(({ field, label, hidden, placeholder }) => (
            <Field key={field} label={label}>
              {hidden ? (
                <input
                  type="password"
                  value={auth[field]}
                  onChange={(e) => set({ ...auth, [field]: e.target.value })}
                  placeholder={placeholder}
                  aria-label={label}
                  autoComplete="new-password"
                  className={input}
                />
              ) : (
                <VariableInput
                  value={auth[field]}
                  onChange={(value) => set({ ...auth, [field]: value })}
                  variables={vars}
                  placeholder={placeholder}
                  aria-label={label}
                  size="form"
                  className={variableBox}
                />
              )}
            </Field>
          ))}
          <Field label="Signature">
            <select
              value={auth.signatureMethod}
              onChange={(e) =>
                set({
                  ...auth,
                  signatureMethod: e.target
                    .value as typeof auth.signatureMethod,
                })
              }
              aria-label="Signature method"
              className={input + " font-sans"}
            >
              <option value="HMAC-SHA1">HMAC-SHA1</option>
              <option value="HMAC-SHA256">HMAC-SHA256</option>
              <option value="PLAINTEXT">PLAINTEXT</option>
            </select>
          </Field>
          <Field label="Add to">
            <select
              value={auth.addTo}
              onChange={(e) =>
                set({ ...auth, addTo: e.target.value as "header" | "query" })
              }
              aria-label="Add OAuth parameters to"
              className={input + " font-sans"}
            >
              <option value="header">Authorization header</option>
              <option value="query">Query parameters</option>
            </select>
          </Field>
          <p className="text-xs text-muted">
            Echoyard signs the request as it is sent, covering the URL, its
            query and a form body, with a new nonce and timestamp each time.
          </p>
        </>
      )}

      {auth.type === "ntlm" && (
        <>
          {NTLM_FIELDS.map(({ field, label, hidden, placeholder }) => (
            <Field key={field} label={label}>
              {hidden ? (
                <input
                  type="password"
                  value={auth[field]}
                  onChange={(e) => set({ ...auth, [field]: e.target.value })}
                  placeholder={placeholder}
                  aria-label={label}
                  autoComplete="new-password"
                  className={input}
                />
              ) : (
                <VariableInput
                  value={auth[field]}
                  onChange={(value) => set({ ...auth, [field]: value })}
                  variables={vars}
                  placeholder={placeholder}
                  aria-label={label}
                  size="form"
                  className={variableBox}
                />
              )}
            </Field>
          ))}
          <p className="text-xs text-muted">
            Echoyard runs the NTLMv2 handshake on one connection and sends the
            request with it.
          </p>
        </>
      )}

      {auth.type !== "none" && auth.type !== "inherit" && (
        <p className="text-xs text-muted">
          You can use {"{{variables}}"} here. They are resolved from the active
          environment when you send.
        </p>
      )}
    </div>
  );
}
