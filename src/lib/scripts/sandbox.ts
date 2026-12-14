import type {
  QuickJSContext,
  QuickJSWASMModule,
} from "quickjs-emscripten-core";
import type { ScriptLog } from "../types";
import { PRELUDE } from "./prelude";

/**
 * Runs one script in QuickJS, a JavaScript engine compiled to WebAssembly.
 * It shares nothing with the page or the server: no network, no storage, no
 * files. Time and memory are limited.
 */

export const SCRIPT_TIMEOUT_MS = 2000;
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

export interface ScriptOutput {
  request: ScriptRequest;
  /** Values given to env.set and vars.set. */
  env: Record<string, string>;
  vars: Record<string, string>;
  tests: { name: string; passed: boolean; message: string }[];
  logs: ScriptLog[];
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
): Promise<ScriptOutput> {
  const quickjs = await load();
  const runtime = quickjs.newRuntime();
  runtime.setMemoryLimit(MEMORY_LIMIT);
  runtime.setMaxStackSize(STACK_LIMIT);
  const context = runtime.newContext();
  try {
    const data = context.newString(JSON.stringify(input));
    context.setProp(context.global, "__input", data);
    data.dispose();
    const prepared = evaluate(context, PRELUDE, "prelude.js");
    if ("error" in prepared) throw new Error(prepared.error);

    const deadline = Date.now() + SCRIPT_TIMEOUT_MS;
    runtime.setInterruptHandler(() => Date.now() > deadline);
    const ran = evaluate(
      context,
      // A function, so a script may `return` early.
      `(function () {\n${code}\n})();`,
      "script.js",
    );
    let error = "error" in ran ? ran.error : undefined;
    if (error === undefined) {
      const jobs = runtime.executePendingJobs();
      if (jobs.error) {
        error = describe(context.dump(jobs.error));
        jobs.error.dispose();
      }
    }

    // What it did before failing is still wanted.
    runtime.setInterruptHandler(() => Date.now() > deadline + 1000);
    const out = evaluate(context, "__output()", "output.js");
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
    try {
      context.dispose();
      runtime.dispose();
    } catch {
      // An interrupted script can leave things behind; they go with the page.
    }
  }
}
