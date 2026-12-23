"use client";

import { inheritedAuth } from "@/lib/auth";
import { findPath } from "@/lib/tree";
import { useAppStore } from "@/store/useAppStore";
import AuthFields, { AUTH_LABELS } from "./AuthFields";

/** The request's Auth tab. */
export default function AuthEditor() {
  const auth = useAppStore((s) => s.draft.auth);
  const draftId = useAppStore((s) => s.draft.id);
  const savedId = useAppStore((s) => s.draft.savedId);
  const collections = useAppStore((s) => s.collections);
  const updateDraft = useAppStore((s) => s.updateDraft);
  const editFolderAuth = useAppStore((s) => s.editFolderAuth);

  const inherited =
    auth.type === "inherit" ? inheritedAuth(collections, savedId) : undefined;
  // The collection the saved request is in, where auth can be set.
  const collectionId = savedId
    ? findPath(collections, savedId)?.[0]
    : undefined;
  const link =
    "text-brand-600 underline-offset-2 hover:underline dark:text-brand-400";

  return (
    <AuthFields
      auth={auth}
      onChange={(next) => updateDraft({ auth: next })}
      stashKey={draftId}
      types={[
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
      ]}
    >
      {auth.type === "none" && (
        <p className="text-sm text-muted">
          This request does not use any authorization.
        </p>
      )}
      {inherited && (
        <p className="text-sm text-muted" aria-label="Inherited auth">
          {inherited.from ? (
            <>
              Uses{" "}
              <span className="font-medium text-fg">
                {AUTH_LABELS[inherited.auth.type]}
              </span>{" "}
              from the {inherited.from.isCollection ? "collection" : "folder"}{" "}
              <span className="font-medium text-fg">{inherited.from.name}</span>
              .{" "}
              <button
                type="button"
                onClick={() => editFolderAuth(inherited.from!.id)}
                className={link}
              >
                Edit it there
              </button>
            </>
          ) : collectionId ? (
            <>
              No folder or collection above this request sets auth, so it&apos;s
              sent without auth.{" "}
              <button
                type="button"
                onClick={() => editFolderAuth(collectionId)}
                className={link}
              >
                Set the collection&apos;s auth
              </button>
            </>
          ) : (
            "This request isn't saved in a collection, so there's no auth to inherit. It's sent without auth."
          )}
        </p>
      )}
    </AuthFields>
  );
}
