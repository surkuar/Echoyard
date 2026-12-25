import path from "node:path";
import { parseArgs } from "node:util";
import { execute } from "@/lib/execute";
import { fetchText } from "@/lib/fetchText";
import { prepareImport } from "@/lib/formats/detect";
import {
  applySync,
  defaultChoice,
  missingVariables,
  planSync,
} from "@/lib/formats/openapiSync";
import type { CollectionFolder } from "@/lib/types";
import { layeredVariableMap, variableLayers } from "@/lib/variables";
import { readWorkspace, writeWorkspace } from "@/lib/workspace/files";
import { readText, UsageError } from "./load";
import { count, type Output, plural, variables } from "./main";

export const SYNC_HELP = `Usage: echoyard sync <workspace> [options]

Updates the collections in a workspace folder from the OpenAPI specs they were
imported from. New and changed operations are applied; your own edits are kept,
and so are requests whose operation is gone from the spec.

  --collection <name>   Sync only this collection
  --spec <file|url>     Read the spec from here (needed when it was imported
                        from a file)
  --remove              Also delete requests whose operation is gone
  --dry-run             Show the changes without writing them
  --var <name=value>    A variable used in the spec's URL (repeatable)
  --timeout <ms>        How long to wait for the spec
  --insecure            Don't check TLS certificates
  -h, --help            Show this help

Exit status: 0 done, 2 something couldn't be read or written.`;

const OPTIONS = {
  collection: { type: "string" },
  spec: { type: "string" },
  remove: { type: "boolean" },
  "dry-run": { type: "boolean" },
  var: { type: "string", multiple: true },
  timeout: { type: "string" },
  insecure: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

const isUrl = (from: string) =>
  /^https?:\/\//i.test(from) || from.startsWith("{{");

/** Update a workspace's collections from their specs (#144). */
export async function sync(argv: string[], io: Output): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: OPTIONS,
      allowPositionals: true,
    });
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    io.out(SYNC_HELP);
    return 0;
  }
  const [dir, ...extra] = positionals;
  if (!dir || extra.length) throw new UsageError(SYNC_HELP);
  const timeoutMs = count(values.timeout, "timeout", 1);
  const given = variables(values.var);

  const workspace = await readWorkspace(dir);
  const { collections, environments, version } = workspace;
  if (workspace.broken)
    throw new UsageError(
      `Some files in the workspace couldn't be read:\n${workspace.warnings.join("\n")}`,
    );
  if (!collections.length)
    throw new UsageError(`There are no collections in ${dir}.`);

  const wanted = values.collection?.toLowerCase();
  const picked = wanted
    ? collections.filter((c) => c.name.toLowerCase() === wanted)
    : values.spec
      ? collections
      : collections.filter((c) => c.source);
  const names = collections.map((c) => `"${c.name}"`).join(", ");
  if (!picked.length)
    throw new UsageError(
      wanted
        ? `There is no collection called "${values.collection}". There are: ${names}.`
        : "No collection here was imported from an OpenAPI spec. Name one with --collection, and its spec with --spec.",
    );
  if (picked.length > 1 && (wanted || values.spec))
    throw new UsageError(
      wanted
        ? `More than one collection is called "${values.collection}".`
        : `Say which collection the spec is for with --collection. There are: ${names}.`,
    );

  const read = (from: string, collection: CollectionFolder) =>
    isUrl(from)
      ? fetchText(
          from,
          {
            ...layeredVariableMap(
              variableLayers({ collections, nodeId: collection.id }),
            ),
            ...given,
          },
          async (request) =>
            (
              await execute({
                ...request,
                timeoutMs,
                ...(values.insecure ? { insecure: true } : {}),
              })
            ).result,
        )
      : readText(from);

  const updated = new Map<string, CollectionFolder>();
  for (const collection of picked) {
    const from = values.spec ?? collection.source?.url;
    if (!from)
      throw new UsageError(
        `"${collection.name}" wasn't imported from a URL. Give its spec with --spec${wanted ? "" : " and --collection"}.`,
      );
    const text = await read(from, collection);
    const spec = prepareImport(text, isUrl(from) ? "" : path.basename(from), {
      schemaAssertions: collection.source?.schemaAssertions,
    });
    if (spec.format !== "openapi")
      throw new UsageError(`${from} isn't an OpenAPI or Swagger document.`);

    const plan = planSync(collection, spec);
    const chosen = defaultChoice(plan);
    if (values.remove) plan.removed.forEach((r) => chosen.add(r.id));
    io.out(`${collection.name}`);
    for (const a of plan.added)
      if (chosen.has(a.id)) io.out(`  + ${a.operation}  ${a.name}`);
    for (const c of plan.changed) {
      io.out(`  ~ ${c.operation}  ${c.name}`);
      for (const line of [...c.changes, ...c.notes.map((n) => `Note: ${n}`)])
        io.out(`      ${line}`);
    }
    for (const r of plan.removed)
      io.out(
        `  - ${r.operation}  ${r.name}${values.remove ? "" : "  (gone from the spec; kept, use --remove to delete)"}`,
      );
    const left = plan.added.filter((a) => !chosen.has(a.id)).length;
    if (left)
      io.out(
        `  ${plural(left, "operation")} left out, because the collection no longer has ${left === 1 ? "it" : "them"}.`,
      );
    if (!chosen.size) io.out("  Nothing to update.");

    const everywhere = new Set(
      [...environments, collection].flatMap((e) =>
        (e.variables ?? []).map((v) => v.key),
      ),
    );
    const missing = missingVariables(
      plan,
      chosen,
      spec.environment.variables,
      (name) => everywhere.has(name),
    );
    if (missing.length)
      io.err(`Warning: no environment sets ${missing.join(", ")} yet.`);

    const { url, file } = collection.source ?? {};
    updated.set(
      collection.id,
      applySync(collection, plan, chosen, {
        ...spec.collection.source!,
        // A spec given for this run doesn't replace the collection's URL.
        ...(url ? { url, file } : isUrl(from) ? { url: from } : {}),
      }),
    );
  }
  if (values["dry-run"]) return 0;

  const written = await writeWorkspace(
    dir,
    {
      collections: collections.map((c) => updated.get(c.id) ?? c),
      environments,
    },
    version,
  );
  if (!written)
    throw new UsageError(
      "The workspace changed while it was being synced, so nothing was written. Try again.",
    );
  return 0;
}
