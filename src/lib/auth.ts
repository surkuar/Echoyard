import { findNode, findPath } from "./tree";
import type { AuthConfig, CollectionFolder, RequestDraft } from "./types";

export type AuthType = AuthConfig["type"];

/** Last values entered for each auth type, so switching back restores them. */
export type AuthStash = Partial<Record<AuthType, AuthConfig>>;

export function defaultAuth(type: AuthType): AuthConfig {
  switch (type) {
    case "bearer":
      return { type, token: "" };
    case "basic":
      return { type, username: "", password: "" };
    case "apikey":
      return { type, key: "X-API-Key", value: "", addTo: "header" };
    case "digest":
      return { type, username: "", password: "" };
    case "awsv4":
      return {
        type,
        accessKey: "",
        secretKey: "",
        sessionToken: "",
        region: "",
        service: "",
      };
    case "oauth2":
      return {
        type,
        grant: "client_credentials",
        tokenUrl: "",
        authUrl: "",
        clientId: "",
        clientSecret: "",
        scope: "",
        audience: "",
        username: "",
        password: "",
        clientAuth: "basic",
      };
    case "oauth1":
      return {
        type,
        consumerKey: "",
        consumerSecret: "",
        token: "",
        tokenSecret: "",
        signatureMethod: "HMAC-SHA1",
        callback: "",
        verifier: "",
        realm: "",
        addTo: "header",
      };
    case "ntlm":
      return { type, username: "", password: "", domain: "", workstation: "" };
    case "inherit":
      return { type };
    default:
      return { type: "none" };
  }
}

/**
 * Switch to another auth type, remembering the current type's values in the
 * stash and restoring the new type's last values (or its defaults).
 */
export function switchAuthType(
  current: AuthConfig,
  type: AuthType,
  stash: AuthStash,
): { auth: AuthConfig; stash: AuthStash } {
  const next = { ...stash, [current.type]: current };
  return { auth: next[type] ?? defaultAuth(type), stash: next };
}

/** Where an inherited auth comes from. */
export interface AuthSource {
  id: string;
  name: string;
  /** True for a top-level collection, false for a folder inside one. */
  isCollection: boolean;
}

/**
 * The auth a request set to Inherit would use: the nearest folder above it
 * that sets one, else its collection's, else none. `requestId` is the saved
 * request's id; for a request that isn't saved there's nothing to inherit.
 */
export function inheritedAuth(
  collections: CollectionFolder[],
  requestId: string | undefined,
): { auth: AuthConfig; from?: AuthSource } {
  const path = requestId ? findPath(collections, requestId) : undefined;
  for (let i = (path?.length ?? 0) - 1; i >= 0; i--) {
    const folder = findNode(collections, path![i]);
    if (folder?.type !== "folder") continue;
    if (folder.auth && folder.auth.type !== "inherit")
      return {
        auth: folder.auth,
        from: { id: folder.id, name: folder.name, isCollection: i === 0 },
      };
  }
  return { auth: { type: "none" } };
}

/** The draft with an Inherit auth replaced by the auth it inherits. */
export function withEffectiveAuth(
  draft: RequestDraft,
  collections: CollectionFolder[],
): RequestDraft {
  if (draft.auth.type !== "inherit") return draft;
  return {
    ...draft,
    auth: structuredClone(inheritedAuth(collections, draft.savedId).auth),
  };
}
