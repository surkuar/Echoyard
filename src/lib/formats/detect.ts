import { parse as parseYaml } from "yaml";
import type { CollectionFolder, KeyValue, RequestDraft } from "../types";
import { type Backup, countNodes, isBackup, parseBackup } from "./backup";
import { looksLikeCurl, parseCurl } from "./curl";
import { fromHar, isHar } from "./har";
import { fromInsomnia, isInsomnia } from "./insomnia";
import { fromOpenApi, isOpenApi, type OpenApiOptions } from "./openapi";
import { specSource } from "./openapiSync";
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
  | "postman-collection"
  | "postman-environment"
  | "echoyard-backup"
  | "openapi"
  | "har"
  | "insomnia"
  | "curl";

export type DetectedFormat = ImportFormat | "yaml" | "unknown";

export const SUPPORTED_SUMMARY =
  "Echoyard can import Postman collections (v2.0/v2.1), Postman environments, OpenAPI 3.0/3.1 and Swagger 2.0 (JSON or YAML), Insomnia exports (v4 JSON, v5 YAML), HAR files, Echoyard backups and cURL commands.";

/**
 * Parse text as JSON, or failing that as YAML. Returns undefined when it's
 * neither, or isn't an object or array.
 */
export function parseDocument(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // not JSON
  }
  try {
    const doc: unknown = parseYaml(text, { maxAliasCount: 100 });
    return doc && typeof doc === "object" ? doc : undefined;
  } catch {
    return undefined;
  }
}

function jsonFormat(json: unknown): DetectedFormat {
  if (!json || typeof json !== "object") return "unknown";
  const d = json as Record<string, unknown>;
  if (isBackup(d)) return "echoyard-backup";
  if (d.info && typeof d.info === "object" && Array.isArray(d.item))
    return "postman-collection";
  if (isPostmanEnvironment(d)) return "postman-environment";
  if (isOpenApi(d)) return "openapi";
  if (isInsomnia(d)) return "insomnia";
  if (isHar(d)) return "har";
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
  const doc = parseDocument(t);
  if (doc !== undefined) {
    const format = jsonFormat(doc);
    // YAML documents that aren't anything Echoyard knows.
    return format === "unknown" ? "yaml" : format;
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
      warnings: string[];
    }
  | {
      format: "postman-environment";
      environment: { name: string; variables: KeyValue[] };
      warnings: string[];
    }
  | {
      format: "openapi";
      collection: CollectionFolder;
      /** baseUrl, path parameters and auth placeholders. */
      environment: { name: string; variables: KeyValue[] };
      /** e.g. "OpenAPI 3.1.0" */
      version: string;
      /** See OpenApiImport. */
      bodies: Map<string, unknown>;
      warnings: string[];
    }
  | { format: "har"; collection: CollectionFolder; warnings: string[] }
  | {
      format: "insomnia";
      collections: CollectionFolder[];
      environments: { name: string; variables: KeyValue[] }[];
      warnings: string[];
    }
  | { format: "curl"; request: RequestDraft; warnings: string[] }
  | { format: "echoyard-backup"; backup: Backup; warnings: string[] };

/**
 * Detect and parse an import. Throws an Error with a message fit to show the
 * user when the text is too big, malformed, or in a format not supported.
 */
export function prepareImport(
  text: string,
  filename = "",
  options: OpenApiOptions = {},
): ImportPlan {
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
      const { collection, warnings } = fromPostman(JSON.parse(text));
      return { format, collection, warnings };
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
    case "openapi": {
      const doc = parseDocument(text);
      if (doc === undefined)
        throw new Error(
          "This looks like an OpenAPI document, but it isn't valid JSON or YAML.",
        );
      const { collection, environment, version, bodies, warnings } =
        fromOpenApi(doc, options);
      collection.source = specSource(
        text,
        filename ? { file: filename } : {},
        collection,
        options,
      );
      return { format, collection, environment, version, bodies, warnings };
    }
    case "har": {
      const doc = parseDocument(text);
      if (doc === undefined) throw new Error("This HAR file isn't valid JSON.");
      const { collection, warnings } = fromHar(doc, filename);
      return { format, collection, warnings };
    }
    case "insomnia": {
      const doc = parseDocument(text);
      if (doc === undefined)
        throw new Error(
          "This looks like an Insomnia export, but it isn't valid JSON or YAML.",
        );
      const { collections, environments, warnings } = fromInsomnia(doc);
      return { format, collections, environments, warnings };
    }
    case "yaml":
      throw new Error(
        `This YAML isn't an OpenAPI, Swagger or Insomnia document. ${SUPPORTED_SUMMARY}`,
      );
    case "unknown": {
      const t = text.trim();
      if (/^[[{]/.test(t))
        throw new Error(
          `This isn't valid JSON, or isn't a format Echoyard knows. ${SUPPORTED_SUMMARY}`,
        );
      throw new Error(`Echoyard doesn't recognise this. ${SUPPORTED_SUMMARY}`);
    }
  }
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** A one-line description of what an import would add. */
export function describeImport(plan: ImportPlan): string {
  switch (plan.format) {
    case "postman-collection": {
      const { requests, folders } = countNodes([plan.collection]);
      return `Postman collection "${plan.collection.name}": found ${plural(requests, "request")} in ${plural(folders, "folder")}, ${plural(plan.collection.variables?.length ?? 0, "collection variable")}.`;
    }
    case "postman-environment":
      return `Postman environment "${plan.environment.name}": found ${plural(plan.environment.variables.length, "variable")}.`;
    case "openapi": {
      const { requests, folders } = countNodes([plan.collection]);
      return `${plan.version} "${plan.collection.name}": found ${plural(requests, "request")} in ${plural(folders, "folder")}, 1 environment.`;
    }
    case "har": {
      const { requests, folders } = countNodes(plan.collection.children);
      return `HAR file "${plan.collection.name}": found ${plural(requests, "request")} to ${plural(folders, "host")}.`;
    }
    case "insomnia": {
      const { requests, folders } = countNodes(plan.collections);
      return `Insomnia export: found ${plural(requests, "request")} in ${plural(folders, "folder")}, ${plural(plan.environments.length, "environment")}.`;
    }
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
