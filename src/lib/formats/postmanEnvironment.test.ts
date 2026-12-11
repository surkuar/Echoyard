import { describe, expect, it } from "vitest";
import { fixture } from "./__fixtures__/read";
import {
  fromPostmanEnvironment,
  isPostmanEnvironment,
  toPostmanEnvironment,
} from "./postmanEnvironment";

describe("Postman environments", () => {
  it("imports an exported environment", () => {
    const env = fromPostmanEnvironment(
      JSON.parse(fixture("postman.postman_environment.json")),
    );
    expect(env.name).toBe("Staging");
    expect(env.variables.map((v) => [v.key, v.value, v.enabled])).toEqual([
      ["baseUrl", "https://staging.example.com", true],
      ["token", "s3cret", true],
      ["retries", "3", false],
    ]);
    // Postman's "secret" type becomes an Echoyard secret (#28).
    expect(env.variables.map((v) => !!v.secret)).toEqual([false, true, false]);
    expect(env.warnings).toEqual([]);
  });

  it("leaves secret values out of exports unless asked (#28)", () => {
    const env = {
      id: "e1",
      name: "Dev",
      variables: [
        { id: "1", key: "token", value: "s3cret", enabled: true, secret: true },
        { id: "2", key: "host", value: "x.test", enabled: true },
      ],
    };
    expect(toPostmanEnvironment(env).values).toEqual([
      { key: "token", value: "", type: "secret", enabled: true },
      { key: "host", value: "x.test", type: "default", enabled: true },
    ]);
    expect(
      toPostmanEnvironment(env, { includeSecrets: true }).values[0],
    ).toEqual({ key: "token", value: "s3cret", type: "secret", enabled: true });
  });

  it("imports globals and fills in a name", () => {
    const env = fromPostmanEnvironment(
      JSON.parse(fixture("postman-globals.json")),
    );
    expect(env.name).toBe("Globals");
    expect(env.variables).toHaveLength(1);
    expect(
      fromPostmanEnvironment({ name: " ", values: [{ key: "a" }] }),
    ).toMatchObject({ name: "Imported", variables: [{ key: "a", value: "" }] });
  });

  it("rejects things that aren't environments", () => {
    expect(isPostmanEnvironment(null)).toBe(false);
    expect(isPostmanEnvironment({ values: {} })).toBe(false);
    expect(() => fromPostmanEnvironment({ info: {}, item: [] })).toThrow(
      "isn't a Postman environment",
    );
  });

  it("round-trips through export", () => {
    const out = toPostmanEnvironment({
      id: "e1",
      name: "Dev",
      variables: [
        { id: "1", key: "a", value: "1", enabled: true },
        { id: "2", key: "b", value: "2", enabled: false },
        { id: "3", key: "", value: "", enabled: true },
      ],
    });
    expect(out._postman_variable_scope).toBe("environment");
    expect(out.values).toEqual([
      { key: "a", value: "1", type: "default", enabled: true },
      { key: "b", value: "2", type: "default", enabled: false },
    ]);
    const back = fromPostmanEnvironment(JSON.parse(JSON.stringify(out)));
    expect(back.name).toBe("Dev");
    expect(back.variables.map((v) => [v.key, v.enabled])).toEqual([
      ["a", true],
      ["b", false],
    ]);
  });
});
