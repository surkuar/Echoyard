import { describe, expect, it } from "vitest";
import {
  interpolate,
  interpolateRows,
  segmentVariables,
  unresolvedVariables,
  variableMap,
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
