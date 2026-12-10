import { describe, expect, it } from "vitest";
import { defaultAuth, switchAuthType } from "./auth";

describe("switchAuthType (#20)", () => {
  it("restores a type's last values when switching back", () => {
    let state = switchAuthType(
      { type: "bearer", token: "secret" },
      "basic",
      {},
    );
    expect(state.auth).toEqual(defaultAuth("basic"));
    state = switchAuthType(
      { type: "basic", username: "ada", password: "pw" },
      "bearer",
      state.stash,
    );
    expect(state.auth).toEqual({ type: "bearer", token: "secret" });
    state = switchAuthType(state.auth, "basic", state.stash);
    expect(state.auth).toEqual({
      type: "basic",
      username: "ada",
      password: "pw",
    });
  });

  it("uses defaults for types not used yet", () => {
    expect(switchAuthType({ type: "none" }, "apikey", {}).auth).toEqual({
      type: "apikey",
      key: "X-API-Key",
      value: "",
      addTo: "header",
    });
    expect(defaultAuth("none")).toEqual({ type: "none" });
  });
});
