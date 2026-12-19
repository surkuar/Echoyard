import { describe, expect, it } from "vitest";
import {
  deleteResponses,
  loadResponse,
  pruneResponses,
  SAVED_BODY_LIMIT,
  saveResponse,
  toSavedResponse,
} from "./responseStore";
import type { ProxyResponse } from "./types";

const response = (patch: Partial<ProxyResponse> = {}): ProxyResponse => ({
  ok: true,
  status: 200,
  statusText: "OK",
  headers: [],
  cookies: [],
  body: "hello",
  bodyEncoding: "utf8",
  contentType: "text/plain",
  sizeBytes: 5,
  timeMs: 1,
  url: "https://a.test",
  ...patch,
});

describe("toSavedResponse", () => {
  it("keeps a small body as it is", () => {
    const r = response();
    expect(toSavedResponse(r)).toBe(r);
  });

  it("cuts a long text body and says so", () => {
    const body = "x".repeat(SAVED_BODY_LIMIT + 10);
    const saved = toSavedResponse(response({ body }));
    expect(saved.body).toHaveLength(SAVED_BODY_LIMIT);
    expect(saved.cutForHistory).toBe(true);
  });

  it("leaves out parsed events and raw bytes it can't keep whole", () => {
    const events = [{ event: "message", id: "", data: "x" }];
    const live = toSavedResponse(
      response({ stream: { times: [1], events, ended: "closed" } }),
    );
    expect(live.stream).toEqual({ times: [1], ended: "closed" });
    const big = toSavedResponse(
      response({ body: "x".repeat(SAVED_BODY_LIMIT + 1), rawBody: "eA==" }),
    );
    expect(big.rawBody).toBeUndefined();
  });

  it("drops a big binary body altogether", () => {
    const body = "A".repeat(SAVED_BODY_LIMIT + 4);
    const saved = toSavedResponse(response({ body, bodyEncoding: "base64" }));
    expect(saved.body).toBe("");
    expect(saved.cutForHistory).toBe(true);
  });
});

// Node has no IndexedDB, so this covers the in-memory fallback. The
// IndexedDB path is covered end to end (e2e/history.spec.ts).
describe("without IndexedDB", () => {
  it("saves, loads, deletes and prunes", async () => {
    await saveResponse("a", response({ body: "A" }));
    await saveResponse("b", response({ body: "B" }));
    await saveResponse("c", response({ body: "C" }));
    expect((await loadResponse("a"))?.body).toBe("A");

    await deleteResponses(["a"]);
    await deleteResponses([]);
    expect(await loadResponse("a")).toBeUndefined();

    await pruneResponses(["c"]);
    expect(await loadResponse("b")).toBeUndefined();
    expect((await loadResponse("c"))?.body).toBe("C");
  });
});
