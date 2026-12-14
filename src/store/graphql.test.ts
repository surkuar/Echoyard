import { afterEach, describe, expect, it, vi } from "vitest";
import { newRequest } from "@/lib/utils";
import { useAppStore } from "./useAppStore";

afterEach(() => vi.unstubAllGlobals());

describe("sending GraphQL (#56)", () => {
  it("doesn't send variables that aren't JSON", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const draft = newRequest({ method: "POST", url: "https://x.test" });
    draft.body = {
      ...draft.body,
      mode: "graphql",
      graphql: { query: "{ a }", variables: "{oops", operationName: "" },
    };
    const result = await useAppStore.getState().executeRequest(draft);
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining("GraphQL variables aren't valid JSON"),
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
