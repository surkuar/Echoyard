import type { AuthConfig } from "./types";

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
