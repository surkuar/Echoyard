import { expect, it, vi } from "vitest";
import { fetchText } from "./fetchText";
import type { ProxyResult } from "./types";

const answer = (patch: Record<string, unknown> = {}) =>
  vi.fn(async () => ({
    ok: true,
    status: 200,
    statusText: "OK",
    body: "openapi: 3.0.3",
    bodyEncoding: "utf8",
    ...patch,
  })) as unknown as (r: unknown) => Promise<ProxyResult>;

it("fills in variables and reads text", async () => {
  const send = answer();
  expect(
    await fetchText(
      "{{host}}/spec?t={{t}}",
      { host: "api.test", t: "a b" },
      send,
    ),
  ) //
    .toBe("openapi: 3.0.3");
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      method: "GET",
      url: "https://api.test/spec?t=a%20b",
    }),
  );
});

it("reads YAML served as binary", async () => {
  const body = Buffer.from("título: 1").toString("base64");
  expect(
    await fetchText("a.test", {}, answer({ body, bodyEncoding: "base64" })),
  ) //
    .toBe("título: 1");
});

it.each([
  ["https://{{host}}/x", {}, "{{host}}"],
  ["https://a.test", { status: 404, statusText: "Not Found" }, "404 Not Found"],
  ["https://a.test", { truncated: { limitBytes: 1 } }, "too big"],
  ["https://a.test", { ok: false, error: "No route" }, "No route"],
])("explains why %s can't be read", async (url, patch, message) => {
  await expect(fetchText(url, {}, answer(patch))).rejects.toThrow(message);
});
