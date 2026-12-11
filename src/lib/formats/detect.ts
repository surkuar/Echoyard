import type { CollectionFolder, KeyValue, RequestDraft } from "../types";
import { type Backup, countNodes, isBackup, parseBackup } from "./backup";
import { looksLikeCurl, parseCurl } from "./curl";
import { fromPostman } from "./postman";
import {
  fromPostmanEnvironment,
  isPostmanEnvironment,
} from "./postmanEnvironment";

/** Files or pasted text bigger than this are refused. */
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

/** What the file picker offers. */
export const IMPORT_ACCEPT =
  ".json,.yaml,.yml,.har,.txt,.sh,application/json,text/plain";

export type ImportFormat =
  "postman-collection" | "postman-environment" | "echoyard-backup" | "curl";

/** Formats recognised but not imported yet, with their display names. */
const UNSUPPORTED = {
  openapi: "OpenAPI / Swagger",
  insomnia: "Insomnia",
  har: "HAR",
  yaml: "YAML",
} as const;

export type DetectedFormat =
  ImportFormat | keyof typeof UNSUPPORTED | "unknown";

export const SUPPORTED_SUMMARY =
  "Echoyard can import Postman collections (v2.0/v2.1), Postman environments, Echoyard backups and cURL commands.";

function jsonFormat(json: unknown): DetectedFormat {
  if (!json || typeof json !== "object") return "unknown";
  const d = json as Record<string, unknown>;
  if (isBackup(d)) return "echoyard-backup";
  if (d.info && typeof d.info === "object" && Array.isArray(d.item))
    return "postman-collection";
  if (isPostmanEnvironment(d)) return "postman-environment";
  if (typeof d.openapi === "string" || typeof d.swagger === "string")
    return "openapi";
  if (d._type === "export" || "__export_format" in d) return "insomnia";
  if (
    d.log &&
    typeof d.log === "object" &&
    Array.isArray((d.log as { entries?: unknown }).entries)
  )
    return "har";
  return "unknown";
}

/** Work out what `text` is, without fully parsing it. */
export function detectFormat(text: string, filename = ""): DetectedFormat {
  const t = text.trim();
  if (looksLikeCurl(t)) return "curl";
  try {
    return jsonFormat(JSON.parse(t));
  } catch {
    // not JSON
  }
  if (/^(openapi|swagger)\s*:/m.test(t)) return "openapi";
  if (/^_type\s*:\s*export/m.test(t)) return "insomnia";
  if (/\.ya?ml$/i.test(filename)) return "yaml";
  if (/\.har$/i.test(filename)) return "har";
  return "unknown";
}

export type ImportPlan =
  | {
      format: "postman-collection";
      collection: CollectionFolder;
      /** Collection variables, added as an environment. */
      variables: KeyValue[];
      warnings: string[];
    }
  | {
      format: "postman-environment";
      environment: { name: string; variables: KeyValue[] };
      warnings: string[];
    }
  | { format: "curl"; request: RequestDraft; warnings: string[] }
  | { format: "echoyard-backup"; backup: Backup; warnings: string[] };

/**
 * Detect and parse an import. Throws an Error with a message fit to show the
 * user when the text is too big, malformed, or in a format not supported.
 */
export function prepareImport(text: string, filename = ""): ImportPlan {
  if (new Blob([text]).size > MAX_IMPORT_BYTES)
    throw new Error(
      `This is too big to import (the limit is ${MAX_IMPORT_BYTES / 1024 / 1024} MB).`,
    );
  if (!text.trim()) throw new Error("There's nothing to import.");
  const format = detectFormat(text, filename);
  switch (format) {
    case "curl": {
      const { request, warnings } = parseCurl(text);
      return { format, request, warnings };
    }
    case "postman-collection": {
      const { collection, variables, warnings } = fromPostman(JSON.parse(text));
      return { format, collection, variables, warnings };
    }
    case "postman-environment": {
      const { name, variables, warnings } = fromPostmanEnvironment(
        JSON.parse(text),
      );
      return { format, environment: { name, variables }, warnings };
    }
    case "echoyard-backup": {
      const { backup, warnings } = parseBackup(JSON.parse(text));
      return { format, backup, warnings };
    }
    case "unknown": {
      const t = text.trim();
      if (/^[[{]/.test(t))
        throw new Error(
          `This isn't valid JSON, or isn't a format Echoyard knows. ${SUPPORTED_SUMMARY}`,
        );
      throw new Error(`Echoyard doesn't recognise this. ${SUPPORTED_SUMMARY}`);
    }
    default:
      throw new Error(
        `${UNSUPPORTED[format]} import isn't supported yet. ${SUPPORTED_SUMMARY}`,
      );
  }
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** A one-line description of what an import would add. */
export function describeImport(plan: ImportPlan): string {
  switch (plan.format) {
    case "postman-collection": {
      const { requests, folders } = countNodes([plan.collection]);
      return `Postman collection "${plan.collection.name}": found ${plural(requests, "request")} in ${plural(folders, "folder")}, ${plural(plan.variables.length ? 1 : 0, "environment")}.`;
    }
    case "postman-environment":
      return `Postman environment "${plan.environment.name}": found ${plural(plan.environment.variables.length, "variable")}.`;
    case "curl":
      return `cURL command: found a ${plan.request.method} request to ${plan.request.url}.`;
    case "echoyard-backup": {
      const d = plan.backup.data;
      const { requests, folders } = countNodes(d.collections);
      const date = plan.backup.exportedAt
        ? ` from ${plan.backup.exportedAt.slice(0, 10)}`
        : "";
      return `Echoyard backup${date}: found ${plural(requests, "request")} in ${plural(folders, "folder")}, ${plural(d.environments.length, "environment")}, ${plural(d.history.length, "history entry", "history entries")} and ${plural(d.mockServers.length, "mock server")}.`;
    }
  }
}
