import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  parseDataFile,
  type RunReport,
  type RunResult,
  toHtml,
  toJsonReport,
  toJUnit,
} from "@/lib/runner";
import { loadEnvironment, loadSource, UsageError } from "./load";
import { run } from "./run";
import { sync } from "./sync";

export const HELP = `Usage: echoyard run <collection> [options]

<collection> is a workspace folder, an Echoyard backup, or a collection file
(Postman, OpenAPI, Insomnia or HAR).

  --env <file|name>     A Postman or workspace environment file, or the name of
                        an environment in <collection>
  --var <name=value>    Set a variable, e.g. a secret (repeatable)
  --folder <name>       Run one collection or folder ("Collection/Folder")
  --data <file>         CSV or JSON rows, one iteration each
  --iterations <n>      Run the requests n times (default 1)
  --delay <ms>          Wait between requests
  --timeout <ms>        Timeout for requests that don't set their own
  --stream-limit <ms>   How long to read an event stream (default 30000)
  --bail                Stop at the first failure
  --insecure            Don't check TLS certificates
  --no-mock             Send to the real API although the environment mocks it
  --reporter <type>     Also report as junit, json or html
  -o, --output <file>   Where the report goes (default: standard output)
  -h, --help            Show this help

Exit status: 0 everything passed, 1 something failed, 2 the run couldn't start.`;

const REPORTERS = {
  junit: toJUnit,
  json: (r: RunReport) => `${JSON.stringify(toJsonReport(r), null, 2)}\n`,
  html: toHtml,
};

export interface Output {
  out: (text: string) => void;
  err: (text: string) => void;
}

const OPTIONS = {
  env: { type: "string" },
  var: { type: "string", multiple: true },
  folder: { type: "string" },
  data: { type: "string" },
  iterations: { type: "string" },
  delay: { type: "string" },
  timeout: { type: "string" },
  "stream-limit": { type: "string" },
  bail: { type: "boolean" },
  insecure: { type: "boolean" },
  "no-mock": { type: "boolean" },
  reporter: { type: "string" },
  output: { type: "string", short: "o" },
  help: { type: "boolean", short: "h" },
} as const;

export function count(value: string | undefined, name: string, least: number) {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < least)
    throw new UsageError(
      `--${name} needs a whole number of at least ${least}.`,
    );
  return n;
}

export function variables(list: string[] = []): Record<string, string> {
  return Object.fromEntries(
    list.map((item) => {
      const eq = item.indexOf("=");
      if (eq < 1) throw new UsageError("--var needs name=value.");
      return [item.slice(0, eq), item.slice(eq + 1)];
    }),
  );
}

const line = (r: RunResult): string => {
  const name = [...r.path, r.name].join(" / ");
  const status = r.status === undefined ? "" : `  ${r.status}`;
  const notes = [
    ...(r.logs ?? []).map((l) => `log: ${l.text}`),
    ...(r.error ? [r.error] : []),
    ...r.tests.filter((t) => !t.passed).map((t) => `${t.name}: ${t.message}`),
  ];
  return [
    `${r.passed ? "✓" : "✗"} ${r.method} ${name}${status}  ${Math.round(r.timeMs)} ms`,
    ...notes.map((n) => `    ${n}`),
  ].join("\n");
};

export const plural = (n: number, word: string) =>
  `${n} ${word}${n === 1 ? "" : "s"}`;

const summary = ({ totals: t, stopped }: RunReport) =>
  `\n${plural(t.requests, "request")}, ${t.failed} failed. ${plural(t.assertions, "assertion")}, ${t.assertions - t.assertionsPassed} failed.${stopped ? " Stopped at the first failure." : ""}`;

/** Run the command line and return the exit status. */
export async function main(argv: string[], io: Output): Promise<number> {
  try {
    if (argv[0] === "sync") return await sync(argv.slice(1), io);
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
      io.out(HELP);
      return 0;
    }
    const [command, file, ...extra] = positionals;
    if (command !== "run" || !file || extra.length) throw new UsageError(HELP);

    const { reporter, output } = values;
    if (reporter !== undefined && !Object.hasOwn(REPORTERS, reporter))
      throw new UsageError("--reporter must be junit, json or html.");
    if (output && !reporter)
      throw new UsageError("--output needs a --reporter.");
    const format = reporter as keyof typeof REPORTERS | undefined;
    // A report on standard output has it to itself.
    const log = format && !output ? io.err : io.out;

    const settings = {
      iterations: count(values.iterations, "iterations", 1) ?? 1,
      delayMs: count(values.delay, "delay", 0) ?? 0,
      timeoutMs: count(values.timeout, "timeout", 1),
      streamLimitMs: count(values["stream-limit"], "stream-limit", 1),
      variables: variables(values.var),
      bail: !!values.bail,
      insecure: !!values.insecure,
      folder: values.folder,
    };
    const source = await loadSource(file);
    for (const w of source.warnings) io.err(`Warning: ${w}`);
    const environment = values.env
      ? await loadEnvironment(values.env, source)
      : source.defaultEnvironment;
    if (environment?.mock?.serverId && !values["no-mock"])
      throw new UsageError(
        `The environment "${environment.name}" sends requests to a mock server, which the command line doesn't run. Add --no-mock to send them to the real API.`,
      );
    for (const v of environment?.variables ?? [])
      if (v.secret && v.enabled && !v.value && !(v.key in settings.variables))
        io.err(
          `Warning: the secret variable "${v.key}" has no value here; set it with --var ${v.key}=...`,
        );

    let data;
    if (values.data) {
      let text;
      try {
        text = await readFile(values.data, "utf8");
      } catch (err) {
        throw new UsageError((err as Error).message);
      }
      data = parseDataFile(text, values.data);
    }

    const report = await run(source, {
      ...settings,
      environment,
      data,
      onResult: (r) => log(line(r)),
      onSkipped: (n) =>
        io.err(
          `Warning: ${plural(n, "WebSocket request")} skipped; the command line only sends HTTP requests.`,
        ),
    });
    log(summary(report));
    if (format) {
      const text = REPORTERS[format](report);
      if (output) {
        await mkdir(path.dirname(path.resolve(output)), { recursive: true });
        await writeFile(output, text);
      } else io.out(text.trimEnd());
    }
    return report.totals.failed ? 1 : 0;
  } catch (err) {
    // Parsers throw ordinary errors with messages fit to show.
    io.err((err as Error).message);
    return 2;
  }
}
