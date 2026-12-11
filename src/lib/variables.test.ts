import { describe, expect, it } from "vitest";
import {
  SECRET_MASK,
  hasSecrets,
  withoutSecretValues,
  applyVariableCompletion,
  completeVariable,
  interpolate,
  interpolateRows,
  segmentVariables,
  unresolvedVariables,
  variableMap,
  variableNames,
  withDynamicVariables,
} from "./variables";

const vars = { baseUrl: "https://api.test", id: "42", empty: "" };

describe("interpolate", () => {
  it("replaces known variables, tolerating whitespace", () => {
    expect(interpolate("{{baseUrl}}/users/{{ id }}", vars)).toBe(
      "https://api.test/users/42",
    );
  });

  it("leaves unknown variables untouched", () => {
    expect(interpolate("{{nope}}/x", vars)).toBe("{{nope}}/x");
  });

  it("replaces with empty strings when defined as empty", () => {
    expect(interpolate("a{{empty}}b", vars)).toBe("ab");
  });

  it("does not recurse into substituted values", () => {
    expect(interpolate("{{a}}", { a: "{{b}}", b: "x" })).toBe("{{b}}");
  });

  it("ignores inherited object keys", () => {
    expect(interpolate("{{toString}}", {})).toBe("{{toString}}");
  });

  it("encodes only substituted values when given an encoder", () => {
    expect(interpolate("a b={{v}}", { v: "c d" }, encodeURIComponent)).toBe(
      "a b=c%20d",
    );
  });
});

describe("variableMap", () => {
  it("includes only enabled variables with a key", () => {
    expect(
      variableMap({
        id: "e",
        name: "Dev",
        variables: [
          { id: "1", key: "a", value: "1", enabled: true },
          { id: "2", key: "b", value: "2", enabled: false },
          { id: "3", key: "", value: "3", enabled: true },
        ],
      }),
    ).toEqual({ a: "1" });
    expect(variableMap(undefined)).toEqual({});
  });
});

describe("interpolateRows", () => {
  it("interpolates keys and values", () => {
    expect(
      interpolateRows(
        [{ id: "1", key: "X-{{id}}", value: "{{baseUrl}}", enabled: true }],
        vars,
      ),
    ).toEqual([
      { id: "1", key: "X-42", value: "https://api.test", enabled: true },
    ]);
  });
});

describe("segmentVariables", () => {
  it("splits text into plain and variable segments", () => {
    expect(segmentVariables("{{baseUrl}}/u/{{x}}", vars)).toEqual([
      {
        text: "{{baseUrl}}",
        variable: {
          name: "baseUrl",
          resolved: true,
          value: "https://api.test",
        },
      },
      { text: "/u/" },
      {
        text: "{{x}}",
        variable: { name: "x", resolved: false, value: undefined },
      },
    ]);
  });
});

describe("unresolvedVariables", () => {
  it("lists each missing name once", () => {
    expect(unresolvedVariables("{{a}}{{id}}{{a}}{{b}}", vars)).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("dynamic variables", () => {
  it("are left alone unless the map asks for them", () => {
    expect(interpolate("{{$guid}}", vars)).toBe("{{$guid}}");
  });

  it("get a fresh value at each use when sending", () => {
    const live = withDynamicVariables(vars);
    const out = interpolate("{{$guid}} {{ $guid }}", live).split(" ");
    expect(out[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(out[1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(out[0]).not.toBe(out[1]);
    expect(Number(interpolate("{{$timestamp}}", live))).toBeGreaterThan(
      1_600_000_000,
    );
    expect(interpolate("{{$isoTimestamp}}", live)).toMatch(
      /^\d{4}-\d{2}-\d{2}T/,
    );
    const n = Number(interpolate("{{$randomInt}}", live));
    expect(Number.isInteger(n) && n >= 0 && n < 1000).toBe(true);
    expect(interpolate("{{baseUrl}}", live)).toBe("https://api.test");
  });

  it("let an environment variable of the same name win", () => {
    expect(
      interpolate("{{$guid}}", withDynamicVariables({ $guid: "fixed" })),
    ).toBe("fixed");
  });

  it("leave unknown $names untouched", () => {
    expect(interpolate("{{$nope}}", withDynamicVariables({}))).toBe(
      "{{$nope}}",
    );
  });

  it("show as resolved, with a description, and are never unresolved", () => {
    const [seg] = segmentVariables("{{$timestamp}}", {});
    expect(seg.variable).toMatchObject({ name: "$timestamp", resolved: true });
    expect(seg.variable?.dynamic).toMatch(/Unix time/);
    expect(unresolvedVariables("{{$guid}} {{$nope}}", {})).toEqual(["$nope"]);
  });
});

describe("completeVariable", () => {
  const names = ["baseUrl", "token", "userId", "apiToken", "$guid"];

  it("offers names after {{, starting-with matches first", () => {
    expect(completeVariable("{{", 2, names)?.options).toEqual(names);
    const c = completeVariable("Bearer {{to", 11, names)!;
    expect(c).toMatchObject({ from: 9, to: 11, query: "to" });
    expect(c.options).toEqual(["token", "apiToken"]);
  });

  it("allows spaces after {{ and stops outside a placeholder", () => {
    expect(completeVariable("{{ ba", 5, names)?.options).toEqual(["baseUrl"]);
    expect(completeVariable("{{baseUrl}} ba", 14, names)).toBeNull();
    expect(completeVariable("plain", 5, names)).toBeNull();
  });

  it("replaces the rest of the name and an existing }}", () => {
    const text = "{{ba}}/users";
    const c = completeVariable(text, 4, names)!;
    expect(c.to).toBe(6);
    expect(applyVariableCompletion(text, c, "baseUrl")).toEqual({
      text: "{{baseUrl}}/users",
      caret: 11,
    });
  });

  it("returns null when nothing matches or the name is complete", () => {
    expect(completeVariable("{{zzz", 5, names)).toBeNull();
    expect(completeVariable("{{token", 7, ["token"])).toBeNull();
  });

  it("lists environment names before dynamic ones", () => {
    const all = variableNames({ a: "1" });
    expect(all[0]).toBe("a");
    expect(all).toContain("$guid");
  });
});

describe("secret variables (#28)", () => {
  const env = {
    id: "e",
    name: "Dev",
    variables: [
      { id: "1", key: "token", value: "s3cret", enabled: true, secret: true },
      { id: "2", key: "empty", value: "", enabled: true, secret: true },
      { id: "3", key: "host", value: "x.test", enabled: true },
    ],
  };

  it("are used when sending, masked for display and left out of snippets", () => {
    expect(variableMap(env)).toEqual({
      token: "s3cret",
      empty: "",
      host: "x.test",
    });
    expect(variableMap(env, "mask")).toEqual({
      token: SECRET_MASK,
      empty: "",
      host: "x.test",
    });
    expect(variableMap(env, "omit")).toEqual({ host: "x.test" });
    expect(interpolate("{{token}}", variableMap(env, "omit"))).toBe(
      "{{token}}",
    );
  });

  it("can be detected and blanked", () => {
    expect(hasSecrets(env)).toBe(true);
    expect(hasSecrets({ ...env, variables: [env.variables[2]] })).toBe(false);
    expect(withoutSecretValues(env).variables.map((v) => v.value)).toEqual([
      "",
      "",
      "x.test",
    ]);
  });
});
