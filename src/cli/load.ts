import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { prepareImport } from "@/lib/formats/detect";
import {
  fromPostmanEnvironment,
  isPostmanEnvironment,
} from "@/lib/formats/postmanEnvironment";
import type { CollectionFolder, Environment, KeyValue } from "@/lib/types";
import { uid } from "@/lib/utils";
import { readWorkspace } from "@/lib/workspace/files";
import { environmentFromContent, readContent } from "@/lib/workspace/format";

/** A problem with what was asked for, to report without a stack trace. */
export class UsageError extends Error {}

export interface Source {
  name: string;
  collections: CollectionFolder[];
  environments: Environment[];
  globals: KeyValue[];
  warnings: string[];
  /** The environment to use when none is named. */
  defaultEnvironment?: Environment;
}

export async function readText(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch (err) {
    throw new UsageError(`Couldn't read ${file}: ${(err as Error).message}`);
  }
}

const environment = (name: string, variables: KeyValue[]): Environment => ({
  id: uid(),
  name,
  variables,
});

const isDirectory = (file: string) =>
  existsSync(file) && statSync(file).isDirectory();

async function loadWorkspaceDir(dir: string): Promise<Source> {
  if (
    !isDirectory(path.join(dir, "collections")) &&
    !isDirectory(path.join(dir, "environments"))
  )
    throw new UsageError(
      `${dir} isn't a workspace folder: it has no collections or environments folder.`,
    );
  const { collections, environments, warnings, broken } =
    await readWorkspace(dir);
  // Running without them could pass while testing less than intended.
  if (broken)
    throw new UsageError(
      `Some files in the workspace couldn't be read:\n${warnings.join("\n")}`,
    );
  return {
    name: path.basename(path.resolve(dir)),
    collections,
    environments,
    globals: [],
    warnings,
  };
}

/** A workspace folder, or a file Echoyard could import. */
export async function loadSource(file: string): Promise<Source> {
  if (isDirectory(file)) return loadWorkspaceDir(file);
  const text = await readText(file);
  const plan = prepareImport(text, path.basename(file));
  const base = {
    name: path.basename(file).replace(/\.[^.]+$/, ""),
    environments: [] as Environment[],
    globals: [] as KeyValue[],
    warnings: plan.warnings,
  };
  switch (plan.format) {
    case "echoyard-backup": {
      if (plan.warnings.length)
        throw new UsageError(
          `Parts of the backup couldn't be read:\n${plan.warnings.join("\n")}`,
        );
      const { collections, environments, globals } = plan.backup.data;
      return { ...base, collections, environments, globals };
    }
    case "postman-collection":
    case "har":
      return {
        ...base,
        name: plan.collection.name,
        collections: [plan.collection],
      };
    case "openapi": {
      const env = environment(
        plan.environment.name,
        plan.environment.variables,
      );
      return {
        ...base,
        name: plan.collection.name,
        collections: [plan.collection],
        environments: [env],
        defaultEnvironment: env,
      };
    }
    case "insomnia":
      return {
        ...base,
        collections: plan.collections,
        environments: plan.environments.map((e) =>
          environment(e.name, e.variables),
        ),
      };
    default:
      throw new UsageError(
        `${file} is a ${plan.format === "curl" ? "cURL command" : "Postman environment"}, not a collection.`,
      );
  }
}

/** `--env`: a Postman or workspace environment file, or a name. */
export async function loadEnvironment(
  wanted: string,
  source: Source,
): Promise<Environment> {
  const named = source.environments.find(
    (e) => e.name.toLowerCase() === wanted.toLowerCase(),
  );
  if (!existsSync(wanted) || isDirectory(wanted)) {
    if (named) return named;
    const names = source.environments.map((e) => `"${e.name}"`).join(", ");
    throw new UsageError(
      `There is no environment file or environment called "${wanted}".${names ? ` There are: ${names}.` : ""}`,
    );
  }
  const text = await readText(wanted);
  const fallback = path.basename(wanted).replace(/\..*$/, "");
  if (/\.ya?ml$/i.test(wanted)) {
    const content = readContent(text);
    if (typeof content.doc.name === "string")
      return environmentFromContent(uid(), content, fallback);
  } else {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new UsageError(`${wanted} isn't valid JSON.`);
    }
    if (isPostmanEnvironment(json)) {
      const { name, variables } = fromPostmanEnvironment(json);
      return environment(name, variables);
    }
  }
  throw new UsageError(
    `${wanted} isn't an environment: use a Postman environment export or a workspace environment file.`,
  );
}
