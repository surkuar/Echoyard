import type { RequestDraft } from "../types";

/** What the Git panel shows about the workspace folder (#143). */

export type ChangeStatus = "added" | "modified" | "deleted" | "conflict";

export interface GitChange {
  /** Path from the workspace folder, with forward slashes. */
  path: string;
  status: ChangeStatus;
  kind: "request" | "folder" | "collection" | "environment" | "file";
  /** The item's name in the app, or the file's when it can't be read. */
  name: string;
  /** For a request's badge. */
  request?: Pick<RequestDraft, "method" | "kind">;
}

export interface GitStatus {
  enabled: true;
  /** Null when no branch is checked out. */
  branch: string | null;
  /** The branch Pull and Push use, if one is set. */
  upstream: string | null;
  /** Commits not pushed, and not pulled, as of the last fetch. */
  ahead: number;
  behind: number;
  /** Where Push publishes a branch without an upstream. */
  publishTo: string | null;
  changes: GitChange[];
}

/** `error` is set when there is a repository but Git won't work on it. */
export type GitInfo = GitStatus | { enabled: false; error?: string };

export interface GitDiff {
  before: string;
  after: string;
}

export type GitAction =
  | { action: "commit"; message: string; paths: string[] }
  | { action: "pull" }
  | { action: "push" };
