import { describe, expect, it, vi } from "vitest";
import {
  MAX_ITERATIONS,
  parseCsv,
  parseDataFile,
  parseRetryAfterMs,
  reportFilename,
  runCollection,
  runItems,
  sleep,
  toJUnit,
  toJsonReport,
  type RunItem,
  type RunOptions,
} from "./runner";
import type { CollectionFolder, ProxyResult, TestResult } from "./types";
import { newRequest } from "./utils";

const folder: CollectionFolder = {
  id: "c",
  type: "folder",
  name: "Shop",
  children: [
    {
      id: "a",
      type: "request",
      request: newRequest({
        name: "Login",
        method: "POST",
        url: "{{host}}/login",
      }),
    },
    {
      id: "f",
      type: "folder",
      name: "Orders",
      children: [
        { id: "b", type: "request", request: newRequest({ name: "List" }) },
        {
          id: "c2",
          type: "request",
          request: newRequest({ name: "Delete", method: "DELETE" }),
        },
      ],
    },
  ],
};

const test = (passed: boolean, name = "res.status eq 200"): TestResult => ({
  id: name,
  name,
  passed,
  message: passed ? "ok" : "got 500",
});
const ok = (tests: TestResult[] = [], status = 200): ProxyResult => ({
  ok: true,
  status,
  statusText: "OK",
  headers: [],
  cookies: [],
  body: "{}",
  bodyEncoding: "utf8",
  contentType: "application/json",
  sizeBytes: 2,
  timeMs: 10,
  url: "https://x.test",
  ...(tests.length ? { tests } : {}),
});

const clock = () => {
  let t = Date.parse("2026-12-11T10:00:00Z");
  return () => new Date((t += 1000));
};

function run(
  send: RunOptions["send"],
  options: Partial<RunOptions> = {},
  items: RunItem[] = runItems(folder),
) {
  return runCollection({
    items,
    iterations: 1,
    name: "Shop",
    send,
    now: clock(),
    sleep: async () => {},
    ...options,
  });
}

describe("runItems", () => {
  it("lists the requests in tree order with their folders", () => {
    expect(
      runItems(folder).map((i) => [i.id, i.path.join("/"), i.enabled]),
    ).toEqual([
      ["a", "", true],
      ["b", "Orders", true],
      ["c2", "Orders", true],
    ]);
  });
});

describe("runCollection", () => {
  it("sends enabled requests in the given order, for each iteration", async () => {
    const calls: string[] = [];
    const items = runItems(folder).reverse();
    items[1].enabled = false;
    const progress = vi.fn();
    const report = await run(
      async (item, _vars, i) => {
        calls.push(`${i}:${item.id}`);
        return ok();
      },
      { iterations: 2, onResult: progress, environment: "Dev" },
      items,
    );
    expect(calls).toEqual(["1:c2", "1:a", "2:c2", "2:a"]);
    expect(progress).toHaveBeenLastCalledWith(expect.anything(), 4, 4);
    expect(report).toMatchObject({
      name: "Shop",
      environment: "Dev",
      iterations: 2,
      startedAt: "2026-12-11T10:00:01.000Z",
      finishedAt: "2026-12-11T10:00:02.000Z",
      totals: { requests: 4, passed: 4, failed: 0, timeMs: 40 },
    });
    expect(report).not.toHaveProperty("stopped");
    expect(report.results[0]).toMatchObject({
      iteration: 1,
      itemId: "c2",
      name: "Delete",
      path: ["Orders"],
      method: "DELETE",
      status: 200,
      sizeBytes: 2,
      passed: true,
    });
  });

  it("runs one iteration per data row, with its values as variables", async () => {
    const seen: Record<string, string>[] = [];
    const report = await run(
      async (_item, vars) => {
        seen.push(vars);
        return ok();
      },
      { iterations: 5, data: [{ user: "ada" }, { user: "bob" }] },
      runItems(folder).slice(0, 1),
    );
    expect(report.iterations).toBe(2);
    expect(seen).toEqual([{ user: "ada" }, { user: "bob" }]);
  });

  it("clamps iterations and waits between requests only", async () => {
    const waits: number[] = [];
    const report = await run(async () => ok(), {
      iterations: 0,
      delayMs: 250,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    expect(report.iterations).toBe(1);
    expect(waits).toEqual([250, 250]);
  });

  it("fails a request on a failed assertion or a send error", async () => {
    let n = 0;
    const report = await run(async () => {
      n++;
      if (n === 1)
        return ok([test(true), test(false, "res.body.id isDefined")]);
      if (n === 2)
        return { ok: false, error: "Could not reach x.test", timeMs: 5 };
      throw new Error("boom");
    });
    expect(report.results.map((r) => [r.passed, r.error])).toEqual([
      [false, undefined],
      [false, "Could not reach x.test"],
      [false, "boom"],
    ]);
    expect(report.totals).toMatchObject({
      passed: 0,
      failed: 3,
      assertions: 2,
      assertionsPassed: 1,
    });
  });

  it("stops at the first failure when asked", async () => {
    let n = 0;
    const report = await run(
      async () => (++n === 2 ? ok([test(false)]) : ok([test(true)])),
      { stopOnFailure: true, iterations: 3 },
    );
    expect(report.results).toHaveLength(2);
    expect(report.stopped).toBe("failure");
  });

  it("stops when cancelled, mid-request or between requests", async () => {
    const abort = new AbortController();
    const report = await run(
      async (item) => {
        if (item.id === "b") {
          abort.abort();
          throw new DOMException("aborted", "AbortError");
        }
        return ok();
      },
      { signal: abort.signal },
    );
    expect(report.results.map((r) => r.itemId)).toEqual(["a"]);
    expect(report.stopped).toBe("cancelled");

    const during = new AbortController();
    const atDelay = await run(async () => ok(), {
      signal: during.signal,
      delayMs: 10,
      sleep: async () => during.abort(),
    });
    expect(atDelay.results).toHaveLength(1);
    expect(atDelay.stopped).toBe("cancelled");

    const before = new AbortController();
    before.abort();
    const none = await run(async () => ok(), { signal: before.signal });
    expect(none.results).toEqual([]);
    expect(none.stopped).toBe("cancelled");
  });

  it("retries network errors and retryable statuses, honoring Retry-After", async () => {
    const waits: number[] = [];
    let calls = 0;
    const item = runItems(folder).slice(0, 1);
    const report = await run(
      async () => {
        calls++;
        if (calls === 1)
          return { ok: false, error: "timeout", timeMs: 15, retryable: true };
        if (calls === 2)
          return {
            ...ok([], 429),
            headers: [["Retry-After", "2"]],
          };
        return ok([test(true)], 200);
      },
      {
        retries: 3,
        retryDelayMs: 250,
        sleep: async (ms) => {
          waits.push(ms);
        },
      },
      item,
    );
    expect(calls).toBe(3);
    expect(waits).toEqual([250, 2000]);
    expect(report.results[0]).toMatchObject({
      status: 200,
      passed: true,
      attempts: 3,
      timeMs: 35,
    });
  });

  it("clamps retries to 5, skips non-retryable statuses, and respects custom retryStatuses", async () => {
    let calls = 0;
    const item = runItems(folder).slice(0, 1);
    const clamped = await run(
      async () => {
        calls++;
        return ok([], 503);
      },
      { retries: 99 },
      item,
    );
    expect(calls).toBe(6);
    expect(clamped.results[0].attempts).toBe(6);

    calls = 0;
    const noRetry = await run(
      async () => {
        calls++;
        return ok([test(false)], 404);
      },
      { retries: 3 },
      item,
    );
    expect(calls).toBe(1);
    expect(noRetry.results[0]).not.toHaveProperty("attempts");

    calls = 0;
    const custom = await run(
      async () => {
        calls++;
        return calls === 1 ? ok([], 418) : ok([], 200);
      },
      { retries: 2, retryStatuses: [418] },
      item,
    );
    expect(calls).toBe(2);
    expect(custom.results[0].attempts).toBe(2);
  });

  it("cancels cleanly while waiting to retry", async () => {
    const abort = new AbortController();
    const item = runItems(folder).slice(0, 1);
    const report = await run(
      async () => ({ ok: false, error: "flaky", timeMs: 5, retryable: true }),
      {
        retries: 3,
        retryDelayMs: 500,
        signal: abort.signal,
        sleep: async () => abort.abort(),
      },
      item,
    );
    expect(report.results).toEqual([]);
    expect(report.stopped).toBe("cancelled");
  });

  it("does not retry non-retryable errors such as script failures or unsupported CLI inputs", async () => {
    const item = runItems(folder).slice(0, 1);
    for (const error of [
      "Before-request script failed: boom",
      "Requests that send files can't be run from the command line.",
    ]) {
      let calls = 0;
      const report = await run(
        async () => {
          calls++;
          return { ok: false, error, timeMs: 0 };
        },
        { retries: 3, retryDelayMs: 10 },
        item,
      );
      expect(calls).toBe(1);
      expect(report.results[0]).toMatchObject({ passed: false, error });
      expect(report.results[0]).not.toHaveProperty("attempts");
    }
  });
});

describe("parseRetryAfterMs", () => {
  it("parses seconds, HTTP-dates, and clamps extremes", () => {
    const now = Date.parse("2026-12-29T00:00:00Z");
    expect(parseRetryAfterMs([["retry-after", "3"]], now)).toBe(3000);
    expect(parseRetryAfterMs([["Retry-After", "999"]], now)).toBe(60_000);
    expect(
      parseRetryAfterMs(
        [["Retry-After", "Tue, 29 Dec 2026 00:00:05 GMT"]],
        now,
      ),
    ).toBe(5000);
    expect(
      parseRetryAfterMs(
        [["Retry-After", "Mon, 28 Dec 2026 23:59:59 GMT"]],
        now,
      ),
    ).toBe(0);
    expect(parseRetryAfterMs([["Retry-After", "bogus"]], now)).toBeUndefined();
    expect(parseRetryAfterMs(undefined, now)).toBeUndefined();
  });
});

describe("sleep", () => {
  it("waits, and ends early when aborted", async () => {
    vi.useFakeTimers();
    let done = false;
    const p = sleep(1000).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(done).toBe(true);

    const abort = new AbortController();
    const q = sleep(10_000, abort.signal);
    abort.abort();
    await q;
    await sleep(0);
    await sleep(5, abort.signal);
    vi.useRealTimers();
  });
});

describe("data files", () => {
  it("reads CSV with quotes, CRLF and a BOM", () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\n\n1,\n')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"'],
      ["1", ""],
    ]);
    expect(parseDataFile("user,pass,\nada,1,z\nbob\n", "d.csv")).toEqual([
      { user: "ada", pass: "1" },
      { user: "bob", pass: "" },
    ]);
  });

  it("reads JSON arrays, turning values into text", () => {
    expect(
      parseDataFile('[{"id":1,"ok":true,"tags":["a"],"none":null}]', "d.json"),
    ).toEqual([{ id: "1", ok: "true", tags: '["a"]', none: "" }]);
  });

  it("explains files it can't use", () => {
    expect(() => parseDataFile("  ")).toThrow("empty");
    expect(() => parseDataFile("[oops", "d.json")).toThrow("valid JSON");
    expect(() => parseDataFile('{"a":1}')).toThrow("array of objects");
    expect(() => parseDataFile("[1,2]")).toThrow("array of objects");
    expect(() => parseDataFile("[]")).toThrow("no rows");
    expect(() => parseDataFile("a,b\n")).toThrow("no rows");
  });
});

describe("reports", () => {
  const report = async () => {
    let n = 0;
    return run(
      async () => {
        n++;
        if (n === 2)
          return ok([test(true), test(false, 'res.body.name eq "<a&b>"')]);
        if (n === 4) return { ok: false, error: "Timed out\u0001", timeMs: 3 };
        return ok();
      },
      { iterations: 2, name: 'Shop "API"' },
    );
  };

  it("writes JUnit XML with a suite per iteration", async () => {
    const xml = toJUnit(await report());
    expect(xml).toContain(
      '<testsuites name="Shop &quot;API&quot;" tests="6" failures="2" time="0.053">',
    );
    expect(xml).toContain(
      '<testsuite name="Shop &quot;API&quot; (iteration 1)" tests="3" failures="1"',
    );
    expect(xml).toContain(
      '<testcase classname="Shop &quot;API&quot; / Orders" name="GET List" time="0.010">',
    );
    expect(xml).toContain(
      '<failure message="1 of 2 assertion(s) failed" type="AssertionFailure">res.body.name eq &quot;&lt;a&amp;b&gt;&quot;: got 500</failure>',
    );
    expect(xml).toContain(
      '<failure message="Timed out" type="RequestError">Timed out</failure>',
    );
    expect(xml).toContain(
      '<testcase classname="Shop &quot;API&quot;" name="POST Login" time="0.010" />',
    );
    expect(xml.match(/<testsuite /g)).toHaveLength(2);
  });

  it("names a single iteration's suite after the collection", async () => {
    const one = await run(async () => ok(), {}, runItems(folder).slice(0, 1));
    const xml = toJUnit(one);
    expect(xml).toContain('<testsuite name="Shop" tests="1" failures="0"');
    // An iteration with no results (cancelled) has no suite.
    expect(
      toJUnit({ ...one, iterations: 2 }).match(/<testsuite /g),
    ).toHaveLength(1);
  });

  it("exports JSON without response bodies", async () => {
    const json = toJsonReport(await report()) as {
      kind: string;
      results: object[];
    };
    expect(json.kind).toBe("run-report");
    expect(json.results).toHaveLength(6);
    for (const r of json.results) expect(r).not.toHaveProperty("response");
  });

  it("names report files", () => {
    const d = new Date("2026-12-11T00:00:00Z");
    expect(reportFilename("My Shop API!", "xml", d)).toBe(
      "my-shop-api-run-2026-12-11.xml",
    );
    expect(reportFilename("!!", "json", d)).toBe(
      "collection-run-2026-12-11.json",
    );
  });
});

describe("response memory and data-row caps (#131)", () => {
  it("caps data-file iterations at MAX_ITERATIONS", async () => {
    const rows = Array.from({ length: MAX_ITERATIONS + 5 }, (_, i) => ({
      i: String(i),
    }));
    const r = await run(
      async () => ok(),
      { data: rows },
      runItems(folder).slice(0, 1),
    );
    expect(r.iterations).toBe(MAX_ITERATIONS);
    expect(r.results).toHaveLength(MAX_ITERATIONS);
  });

  it("drops oldest passing response bodies first while keeping failures within budget", async () => {
    const items = runItems(folder).slice(0, 1);
    const r = await run(
      async (_item, _vars, iteration) => {
        const res = ok(
          iteration === 1
            ? [{ id: "1", name: "fail", passed: false, message: "boom" }]
            : [],
        );
        return { ...res, body: "x".repeat(10), sizeBytes: 10 };
      },
      { iterations: 4, maxRetainedResponseBytes: 25 },
      items,
    );
    // Budget 25 keeps 2 of 4 (10 B each): failed iter 1 + newest iter 4.
    expect(r.results[0].passed).toBe(false);
    expect(r.results[0].response).toBeDefined();
    expect(r.results[1].response).toBeUndefined();
    expect(r.results[1].responseDropped).toBe(true);
    expect(r.results[2].response).toBeUndefined();
    expect(r.results[2].responseDropped).toBe(true);
    expect(r.results[3].response).toBeDefined();
    expect(r.results[3].responseDropped).toBeUndefined();
  });
});
