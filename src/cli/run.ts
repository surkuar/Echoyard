import { withEffectiveAuth } from "@/lib/auth";
import { storeCookies, type StoredCookie } from "@/lib/cookieJar";
import { execute } from "@/lib/execute";
import {
  type RunItem,
  type RunReport,
  runCollection,
  runItems,
  type RunResult,
} from "@/lib/runner";
import type { OAuthToken } from "@/lib/oauth2";
import { scriptChain } from "@/lib/scripts/chain";
import { sendDraft } from "@/lib/sendDraft";
import { findNode, flattenRequests, listFolders } from "@/lib/tree";
import type {
  CollectionFolder,
  Environment,
  ProxyRequest,
  ProxyResult,
  RequestDraft,
} from "@/lib/types";
import {
  layeredVariableMap,
  variableLayers,
  variableMap,
} from "@/lib/variables";
import { type Source, UsageError } from "./load";

export interface RunSettings {
  environment?: Environment;
  folder?: string;
  data?: Record<string, string>[];
  iterations: number;
  delayMs: number;
  bail: boolean;
  /** `--var` values; only a data file row wins over them. */
  variables: Record<string, string>;
  timeoutMs?: number;
  /** How long an event stream is read for. */
  streamLimitMs?: number;
  insecure: boolean;
  onResult?: (result: RunResult) => void;
  /** Told how many WebSocket requests are left out of the run. */
  onSkipped?: (sockets: number) => void;
}

const pathKey = (label: string) =>
  label
    .split("/")
    .map((p) => p.trim().toLowerCase())
    .join("/");

/** The collection or folder called `wanted`, by name or "Collection/Folder". */
function findFolder(
  collections: CollectionFolder[],
  wanted: string,
): { folder: CollectionFolder; path: string[] } {
  const all = listFolders(collections).map((f) => ({
    ...f,
    folder: findNode(collections, f.id) as CollectionFolder,
  }));
  const key = pathKey(wanted);
  let found = all.filter((f) => pathKey(f.label) === key);
  if (!found.length)
    found = all.filter(
      (f) => f.folder.name.toLowerCase() === wanted.toLowerCase(),
    );
  if (found.length === 1)
    return { folder: found[0].folder, path: found[0].label.split(" / ") };
  const list = (found.length ? found : all).map((f) => `"${f.label}"`);
  throw new UsageError(
    found.length
      ? `More than one folder is called "${wanted}": ${list.join(", ")}. Give its path, as Collection/Folder.`
      : `There is no folder called "${wanted}". There are: ${list.join(", ")}.`,
  );
}

const itemsOf = (folder: CollectionFolder, prefix: string[]): RunItem[] =>
  runItems(folder).map((item) => ({
    ...item,
    // Inherited auth and variables are found through the saved request's id.
    request: { ...item.request, savedId: item.id },
    path: [...prefix, ...item.path],
  }));

/** `env` with what env.set wrote, for the rest of the run only. */
function withValues(
  env: Environment,
  values: Record<string, string>,
): Environment {
  const set = Object.entries(values).map(([key, value]) => ({
    id: `script:${key}`,
    key,
    value,
    enabled: true,
  }));
  // Later rows win.
  return { ...env, variables: [...env.variables, ...set] };
}

const hasFiles = ({ body }: ProxyRequest) =>
  body?.type === "binary" ||
  (body?.type === "form-data" && !!body.files?.length);

/** Run the requests of `source` in order and report how they did. */
export async function run(
  source: Source,
  settings: RunSettings,
): Promise<RunReport> {
  const { collections, globals } = source;
  const picked = settings.folder
    ? findFolder(collections, settings.folder)
    : undefined;
  // A lone collection names the report instead of every request's path.
  const only = !picked && collections.length === 1 ? collections[0] : undefined;
  const items = picked
    ? itemsOf(picked.folder, picked.path)
    : collections.flatMap((c) => itemsOf(c, only ? [] : [c.name]));
  const all = picked ? [picked.folder] : collections;
  const sockets = flattenRequests(all).length - items.length;
  if (sockets) settings.onSkipped?.(sockets);
  // Nothing sent must not look like everything passed.
  if (!items.length) throw new UsageError("There are no requests to run.");

  let jar: StoredCookie[] = [];
  // Tokens are fetched once and shared by the requests of the run.
  const tokens = new Map<string, OAuthToken>();
  // What scripts set lasts for the run, so requests can build on each other.
  let runtime: Record<string, string> = {};
  let environment = settings.environment;
  const send = (
    draft: RequestDraft,
    row: Record<string, string>,
  ): Promise<ProxyResult> => {
    const sent = withEffectiveAuth(draft, collections);
    const variables = () => ({
      ...layeredVariableMap(
        variableLayers({
          globals,
          collections,
          environment,
          nodeId: sent.savedId,
          requestVariables: sent.variables,
        }),
      ),
      ...settings.variables,
      ...runtime,
      // A data row overrides every other scope, as documented (#104).
      ...row,
    });
    return sendDraft(sent, variables, {
      scripts: {
        chain: scriptChain(collections, sent),
        environment: () =>
          environment
            ? { name: environment.name, variables: variableMap(environment) }
            : null,
        setEnvironmentVariables: (values) => {
          environment = withValues(environment!, values);
        },
        setRuntimeVariables: (values) => {
          runtime = { ...runtime, ...values };
        },
      },
      // Nothing is written back to files: a run keeps them in memory.
      keepVariables: (values) => {
        for (const { name, value, scope } of values) {
          if (scope === "environment" && environment) {
            delete runtime[name];
            environment = withValues(environment, { [name]: value });
          } else runtime = { ...runtime, [name]: value };
        }
      },
      tokens: {
        get: (key) => tokens.get(key),
        set: (key, token) => tokens.set(key, token),
      },
      cookies: () => jar,
      keepCookies: (sources) => {
        jar = storeCookies(jar, sources);
      },
      transport: async (request) => {
        if (hasFiles(request))
          return {
            result: {
              ok: false,
              error:
                "Requests that send files can't be run from the command line.",
              timeMs: 0,
            },
          };
        const { result } = await execute({
          ...request,
          timeoutMs: request.timeoutMs ?? settings.timeoutMs,
          streamLimitMs: settings.streamLimitMs,
          ...(settings.insecure ? { insecure: true } : {}),
        });
        return { result };
      },
    });
  };

  return runCollection({
    name: (picked?.folder ?? only)?.name ?? source.name,
    environment: settings.environment?.name ?? null,
    items,
    iterations: settings.iterations,
    data: settings.data,
    delayMs: settings.delayMs,
    stopOnFailure: settings.bail,
    send: (item, row) => send(item.request, row),
    onResult: settings.onResult,
  });
}
