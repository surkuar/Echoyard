import { findNode, findPath } from "../tree";
import type { CollectionFolder, RequestDraft, Scripts } from "../types";

/** The scripts of one level, and whose they are for messages. */
export interface ScriptLevel extends Scripts {
  name: string;
}

/** The scripts that apply to a request: collection, folders, then its own. */
export function scriptChain(
  collections: CollectionFolder[],
  draft: Pick<RequestDraft, "savedId" | "scripts">,
): ScriptLevel[] {
  const path = draft.savedId
    ? (findPath(collections, draft.savedId) ?? [])
    : [];
  const folders = path.flatMap((id) => {
    const node = findNode(collections, id);
    return node?.type === "folder" && node.scripts
      ? [{ ...node.scripts, name: `"${node.name}"` }]
      : [];
  });
  return draft.scripts
    ? [...folders, { ...draft.scripts, name: "this request" }]
    : folders;
}

/** Scripts worth saving: undefined when there is no code. */
export function tidyScripts(scripts: Scripts): Scripts | undefined {
  const tidy = {
    ...(scripts.pre?.trim() ? { pre: scripts.pre } : {}),
    ...(scripts.post?.trim() ? { post: scripts.post } : {}),
  };
  return tidy.pre || tidy.post ? tidy : undefined;
}
