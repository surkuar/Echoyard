import { describe, expect, it } from "vitest";
import type { CollectionFolder, KeyValue } from "./types";
import {
  SECRET_MASK,
  describeSource,
  interpolate,
  layeredVariableMap,
  layersHaveSecrets,
  segmentVariables,
  variableLayers,
  variableSource,
} from "./variables";

const v = (key: string, value: string, extra: Partial<KeyValue> = {}) => ({
  id: `${key}-${value}`,
  key,
  value,
  enabled: true,
  ...extra,
});

/** Every name, as each scope that is at or above it defines it. */
const names = ["a", "b", "c", "d", "e"];
const from = (scope: string, start: number) =>
  names.slice(start).map((n) => v(n, scope));

const collections: CollectionFolder[] = [
  {
    id: "c",
    type: "folder",
    name: "Shop",
    variables: from("collection", 1),
    children: [
      {
        id: "outer",
        type: "folder",
        name: "Outer",
        variables: [v("d", "outer"), v("f", "outer")],
        children: [
          {
            id: "inner",
            type: "folder",
            name: "Inner",
            variables: [v("d", "inner")],
            children: [{ id: "r", type: "request", request: {} as never }],
          },
        ],
      },
    ],
  },
];

const context = {
  globals: from("global", 0),
  collections,
  environment: {
    id: "env",
    name: "Dev",
    variables: from("environment", 2),
  },
  nodeId: "r",
  requestVariables: from("request", 4),
};

describe("variable scopes (#55)", () => {
  it("ranks global < collection < environment < folder < request", () => {
    const vars = layeredVariableMap(variableLayers(context));
    expect(names.map((n) => vars[n])).toEqual([
      "global",
      "collection",
      "environment",
      "inner",
      "request",
    ]);
    // An outer folder still provides what the inner one doesn't set.
    expect(vars.f).toBe("outer");
  });

  it("only applies the collection and folders the request is in", () => {
    const outside = layeredVariableMap(
      variableLayers({ ...context, nodeId: undefined }),
    );
    expect(outside.b).toBe("global");
    expect(outside.f).toBeUndefined();
    // A folder sees itself and what is above it, not what is below.
    const outer = layeredVariableMap(
      variableLayers({ collections, nodeId: "outer" }),
    );
    expect([outer.b, outer.d]).toEqual(["collection", "outer"]);
    expect(
      variableLayers({ collections, nodeId: "gone", globals: [] }),
    ).toEqual([]);
  });

  it("skips disabled rows, so the scope below shows through", () => {
    const vars = layeredVariableMap(
      variableLayers({
        globals: [v("a", "global")],
        requestVariables: [v("a", "request", { enabled: false }), v("", "x")],
      }),
    );
    expect(vars).toEqual(expect.objectContaining({ a: "global" }));
    expect(Object.keys(vars)).toEqual(["a"]);
  });

  it("never fills an omitted secret in from a lower scope", () => {
    const layers = variableLayers({
      globals: [v("token", "global-token")],
      requestVariables: [v("token", "s3cret", { secret: true })],
    });
    expect(layersHaveSecrets(layers)).toBe(true);
    expect(interpolate("{{token}}", layeredVariableMap(layers))).toBe("s3cret");
    expect(interpolate("{{token}}", layeredVariableMap(layers, "omit"))).toBe(
      "{{token}}",
    );
    expect(layeredVariableMap(layers, "mask").token).toBe(SECRET_MASK);
  });

  it("says where each value came from", () => {
    const vars = layeredVariableMap(variableLayers(context));
    expect(names.map((n) => describeSource(variableSource(vars, n)!))).toEqual([
      "globals",
      'collection "Shop"',
      'environment "Dev"',
      'folder "Inner"',
      "this request",
    ]);
    // Kept through a copy, and shown on the highlighted segment.
    expect(variableSource({ ...vars }, "c")?.scope).toBe("environment");
    expect(segmentVariables("{{b}}", vars)[0].variable?.source).toEqual({
      scope: "collection",
      name: "Shop",
    });
    expect(variableSource(vars, "missing")).toBeUndefined();
    expect(describeSource({ scope: "folder" })).toBe('folder "Untitled"');
  });
});
