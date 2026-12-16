import type {
  QuickJSContext,
  QuickJSWASMModule,
} from "quickjs-emscripten-core";
import { schemaErrors } from "../jsonSchema";
import type { Json } from "../jsonTree";
import type { ScriptLog } from "../types";
import { PRELUDE } from "./prelude";

/**
 * Runs one script in QuickJS, a JavaScript engine compiled to WebAssembly.
 * It shares nothing with the page or the server: no storage, no files, and no
 * network except sendRequest (#91), which the sender performs. Time and
 * memory are limited.
 */

/** How long a script's own code may run, waiting not included. */
export const SCRIPT_TIMEOUT_MS = 2000;
/** How long it may take in all, with the requests it waits for. */
export const SCRIPT_TOTAL_MS = 30_000;
export const SCRIPT_MAX_REQUESTS = 20;
const MEMORY_LIMIT = 128 * 1024 * 1024;
// Low enough that QuickJS gives up before the host's own stack does.
const STACK_LIMIT = 256 * 1024;

export interface ScriptRequest {
  method: string;
  url: string;
  headers: [string, string][];
  body?: string;
  /** Set by req.setBody. */
  bodySet?: boolean;
}

export interface ScriptInput {
  request: ScriptRequest;
  response?: {
    status: number;
    statusText: string;
    headers: Record<string, string>;
    body: string;
    responseTime: number;
  };
  /** The active environment's variables, or null without one. */
  env: { name: string; variables: Record<string, string> } | null;
  /** What {{name}} stands for. */
  vars: Record<string, string>;
}

/** What sendRequest was asked for, {{variables}} filled in. */
export interface ScriptHttpRequest {
  method: string;
  url: string;
  headers: [string, string][];
  body?: string;
}

export interface ScriptHttpResponse {
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  responseTime: number;
}

/** Performs a script's request; rejects when it couldn't be sent. */
export type ScriptSend = (
  request: ScriptHttpRequest,
) => Promise<ScriptHttpResponse>;

export interface ScriptOutput {
  request: ScriptRequest;
  /** Values given to env.set and vars.set. */
  env: Record<string, string>;
  vars: Record<string, string>;
  tests: { name: string; passed: boolean; message: string }[];
  logs: ScriptLog[];
  /** What a sendRequest callback threw. */
  failure?: string;
  /** Why the script stopped, if it threw or ran out of time. */
  error?: string;
}

let engine: Promise<QuickJSWASMModule> | undefined;

/** Loaded on first use: most requests have no scripts. */
function load(): Promise<QuickJSWASMModule> {
  engine ??= Promise.all([
    import("quickjs-emscripten-core"),
    import("@jitl/quickjs-singlefile-browser-release-sync"),
  ]).then(([core, variant]) =>
    core.newQuickJSWASMModuleFromVariant(variant.default),
  );
  // A failed load can be tried again.
  engine.catch(() => (engine = undefined));
  return engine;
}

function describe(error: unknown): string {
  const e = error as { name?: string; message?: string; stack?: string };
  if (typeof e !== "object" || !e?.message) return String(error);
  if (e.message === "interrupted")
    return `It ran for more than ${SCRIPT_TIMEOUT_MS / 1000} seconds.`;
  // Line 1 is the wrapper around the script.
  const line = e.stack?.match(/script\.js:(\d+)/)?.[1];
  const at = line ? ` (line ${Number(line) - 1})` : "";
  return `${e.name}: ${e.message}${at}`;
}

/** Evaluate `code`; the thrown value's description if it throws. */
function evaluate(
  context: QuickJSContext,
  code: string,
  filename: string,
): { value: unknown } | { error: string } {
  const result = context.evalCode(code, filename);
  if (result.error) {
    const error = context.dump(result.error) as unknown;
    result.error.dispose();
    return { error: describe(error) };
  }
  const value = context.dump(result.value) as unknown;
  result.value.dispose();
  return { value };
}

export async function runScript(
  code: string,
  input: ScriptInput,
  send?: ScriptSend,
): Promise<ScriptOutput> {
  const quickjs = await load();
  const runtime = quickjs.newRuntime();
  runtime.setMemoryLimit(MEMORY_LIMIT);
  runtime.setMaxStackSize(STACK_LIMIT);
  const context = runtime.newContext();

  /** Requests under way, and the promises waiting for them. */
  const waiting = new Set<Promise<void>>();
  const promises: ReturnType<typeof context.newPromise>[] = [];
  let finished = false;
  let sent = 0;

  // Only time spent running counts against the script's own limit.
  let spent = 0;
  let since = 0;
  let limit = SCRIPT_TIMEOUT_MS;
  const running = <T>(work: () => T): T => {
    since = Date.now();
    try {
      return work();
    } finally {
      spent += Date.now() - since;
    }
  };

  try {
    const data = context.newString(JSON.stringify(input));
    context.setProp(context.global, "__input", data);
    data.dispose();
    // assert.schema (#90): the validator runs out here, on JSON text.
    const validate = context.newFunction("__validate", (value, schema) => {
      let errors: string[];
      try {
        errors = schemaErrors(
          JSON.parse(context.getString(value)) as Json,
          JSON.parse(context.getString(schema)),
        );
      } catch (err) {
        errors = [(err as Error).message];
      }
      return context.newString(JSON.stringify(errors));
    });
    context.setProp(context.global, "__validate", validate);
    validate.dispose();
    const sendRequest = context.newFunction("__send", (json) => {
      const request = JSON.parse(context.getString(json)) as ScriptHttpRequest;
      const promise = context.newPromise();
      promises.push(promise);
      const answer = !send
        ? Promise.reject(new Error("Requests can't be sent from here."))
        : ++sent > SCRIPT_MAX_REQUESTS
          ? Promise.reject(
              new Error(
                `A script can send at most ${SCRIPT_MAX_REQUESTS} requests.`,
              ),
            )
          : send(request);
      const settled: Promise<void> = answer
        .then(
          (response) => {
            // Too late once the script has been given up on.
            if (finished) return;
            const value = context.newString(JSON.stringify(response));
            promise.resolve(value);
            value.dispose();
          },
          (err: unknown) => {
            if (finished) return;
            const error = context.newError((err as Error).message);
            promise.reject(error);
            error.dispose();
          },
        )
        .finally(() => waiting.delete(settled));
      waiting.add(settled);
      return promise.handle;
    });
    context.setProp(context.global, "__send", sendRequest);
    sendRequest.dispose();
    const prepared = evaluate(context, PRELUDE, "prelude.js");
    if ("error" in prepared) throw new Error(prepared.error);

    runtime.setInterruptHandler(() => spent + Date.now() - since > limit);
    const deadline = Date.now() + SCRIPT_TOTAL_MS;
    let error: string | undefined;
    // An async function, so a script may `await` and `return` early.
    const ran = running(() =>
      context.evalCode(`(async function () {\n${code}\n})();`, "script.js"),
    );
    if (ran.error) {
      error = describe(context.dump(ran.error));
      ran.error.dispose();
    } else {
      const main = ran.value;
      // Until the script and every request it started are done.
      for (;;) {
        const jobs = running(() => runtime.executePendingJobs());
        if (jobs.error) {
          error = describe(context.dump(jobs.error));
          jobs.error.dispose();
          break;
        }
        if (!waiting.size) break;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = await Promise.race([
          Promise.race(waiting).then(() => false),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(true), deadline - Date.now());
          }),
        ]);
        clearTimeout(timer);
        if (late) {
          error = `It took more than ${SCRIPT_TOTAL_MS / 1000} seconds.`;
          break;
        }
      }
      const state = context.getPromiseState(main);
      if (state.type === "rejected") {
        error ??= describe(context.dump(state.error));
        state.error.dispose();
      } else if (state.type === "pending")
        error ??= "It's waiting for something that never happens.";
      else state.value.dispose();
      main.dispose();
    }

    // What it did before failing is still wanted.
    limit = spent + 1000;
    const out = running(() => evaluate(context, "__output()", "output.js"));
    if ("error" in out || typeof out.value !== "string")
      return {
        request: input.request,
        env: {},
        vars: {},
        tests: [],
        logs: [],
        error: error ?? "The script's results couldn't be read.",
      };
    const output = JSON.parse(out.value) as ScriptOutput;
    error ??= output.failure;
    return error === undefined ? output : { ...output, error };
  } catch (err) {
    // The engine itself failed (say, the host's stack ran out), which can
    // leave it in a bad state: start a new one next time.
    engine = undefined;
    return {
      request: input.request,
      env: {},
      vars: {},
      tests: [],
      logs: [],
      error: `It couldn't be run: ${(err as Error).message}`,
    };
  } finally {
    finished = true;
    try {
      promises.forEach((p) => p.dispose());
      context.dispose();
      runtime.dispose();
    } catch {
      // An interrupted script can leave things behind; they go with the page.
    }
  }
}
