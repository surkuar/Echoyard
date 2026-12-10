import { describe, expect, it } from "vitest";
import { newRequest } from "@/lib/utils";
import { addToHistory, HISTORY_LIMIT } from "./useAppStore";

describe("addToHistory", () => {
  const ok = {
    ok: true as const,
    status: 201,
    statusText: "Created",
    headers: [],
    cookies: [],
    body: "",
    bodyEncoding: "utf8" as const,
    contentType: "",
    sizeBytes: 0,
    timeMs: 12,
    url: "u",
  };

  it("adds newest first with status and timing, unlinked from collections", () => {
    const draft = newRequest({ url: "https://a.test", savedId: "saved-1" });
    const [entry] = addToHistory([], draft, ok);
    expect(entry).toMatchObject({ status: 201, timeMs: 12 });
    expect(entry.request.url).toBe("https://a.test");
    expect(entry.request.savedId).toBeUndefined();
    expect(entry.request).not.toBe(draft);
  });

  it("records errors", () => {
    const [entry] = addToHistory([], newRequest(), {
      ok: false,
      error: "boom",
      timeMs: 3,
    });
    expect(entry).toMatchObject({ error: "boom", timeMs: 3 });
    expect(entry.status).toBeUndefined();
  });

  it(`keeps at most ${HISTORY_LIMIT} entries`, () => {
    let h = addToHistory([], newRequest({ url: "first" }), ok);
    for (let i = 0; i < HISTORY_LIMIT + 5; i++)
      h = addToHistory(h, newRequest({ url: `n${i}` }), ok);
    expect(h).toHaveLength(HISTORY_LIMIT);
    expect(h[0].request.url).toBe(`n${HISTORY_LIMIT + 4}`);
    expect(h.some((e) => e.request.url === "first")).toBe(false);
  });
});
