import { describe, expect, it } from "vitest";
import {
  defaultAuth,
  inheritedAuth,
  switchAuthType,
  withEffectiveAuth,
} from "./auth";
import type { AuthConfig, CollectionFolder } from "./types";
import { newRequest } from "./utils";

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

describe("inherited auth (#54)", () => {
  const bearer = { type: "bearer" as const, token: "T" };
  const basic = { type: "basic" as const, username: "u", password: "p" };
  const request = (id: string, auth: AuthConfig = { type: "inherit" }) => ({
    id,
    type: "request" as const,
    request: newRequest({ name: id, auth, savedId: id }),
  });
  const tree: CollectionFolder[] = [
    {
      id: "c",
      type: "folder",
      name: "Shop",
      auth: bearer,
      children: [
        request("top"),
        {
          id: "f",
          type: "folder",
          name: "Admin",
          auth: basic,
          children: [
            request("admin"),
            {
              id: "g",
              type: "folder",
              name: "Pass",
              auth: { type: "inherit" },
              children: [request("deep"), request("own", { type: "none" })],
            },
          ],
        },
      ],
    },
    { id: "d", type: "folder", name: "Bare", children: [request("bare")] },
  ];

  it("uses the nearest folder that sets auth, else the collection's", () => {
    expect(inheritedAuth(tree, "top")).toEqual({
      auth: bearer,
      from: { id: "c", name: "Shop", isCollection: true },
    });
    expect(inheritedAuth(tree, "admin").from?.name).toBe("Admin");
    expect(inheritedAuth(tree, "deep")).toEqual({
      auth: basic,
      from: { id: "f", name: "Admin", isCollection: false },
    });
  });

  it("is no auth when nothing above sets it, or the request isn't saved", () => {
    expect(inheritedAuth(tree, "bare")).toEqual({ auth: { type: "none" } });
    expect(inheritedAuth(tree, undefined)).toEqual({ auth: { type: "none" } });
    expect(inheritedAuth(tree, "missing")).toEqual({ auth: { type: "none" } });
  });

  it("replaces only Inherit with the inherited auth", () => {
    const deep = newRequest({ auth: { type: "inherit" }, savedId: "deep" });
    const resolved = withEffectiveAuth(deep, tree);
    expect(resolved.auth).toEqual(basic);
    expect(resolved.auth).not.toBe(basic);
    const own = newRequest({ auth: { type: "none" }, savedId: "own" });
    expect(withEffectiveAuth(own, tree)).toBe(own);
    expect(defaultAuth("inherit")).toEqual({ type: "inherit" });
  });
});
