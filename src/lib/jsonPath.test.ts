import { describe, expect, it } from "vitest";
import { queryJson, stringifyJson } from "./jsonPath";
import { parseJson } from "./jsonTree";

const data = parseJson(`{
  "items": [
    { "id": 1, "active": true, "name": "Ada", "tags": ["a", "b"], "price": 9.5 },
    { "id": 2, "active": false, "name": "Bob", "tags": [], "price": 20 },
    { "id": 12345678901234567891, "active": true, "name": "Cy" }
  ],
  "max": 10,
  "odd key": { "id": 7 }
}`);

const q = (path: string) => queryJson(data, path).map((v) => stringifyJson(v));

describe("queryJson", () => {
  it.each([
    ["$.max", ["10"]],
    ["$['odd key'].id", ["7"]],
    ["$.items[0].name", ['"Ada"']],
    ["$.items[-1].name", ['"Cy"']],
    ["$.items[0,1].id", ["1", "2"]],
    ["$.items[1:].name", ['"Bob"', '"Cy"']],
    ["$.items[::-1].name", ['"Cy"', '"Bob"', '"Ada"']],
    ["$.items[*].id", ["1", "2", "12345678901234567891"]],
    ["$..id", ["1", "2", "12345678901234567891", "7"]],
    ["$.items[?(@.active)].id", ["1", "2", "12345678901234567891"]],
    ["$.items[?(@.active == true)].id", ["1", "12345678901234567891"]],
    ["$.items[?@.price > $.max].name", ['"Bob"']],
    ["$.items[?(@.price < 10 && @.active)].name", ['"Ada"']],
    ["$.items[?(@.name == 'Bob' || !(@.price))].name", ['"Bob"', '"Cy"']],
    ["$.items[?(@.name =~ /^a/i)].id", ["1"]],
    ["$.items[?(@.tags.length > 0)].id", ["1"]],
    ["$.items[?(@.id == 12345678901234567891)].name", ['"Cy"']],
    ["$.items[?(@.id == 12345678901234567890)].name", []],
    ["$.items[?(@.id > 12345678901234567890)].name", ['"Cy"']],
    ["$.nothing[0]", []],
    ["$.constructor", []],
  ])("%s", (path, expected) => {
    expect(q(path)).toEqual(expected);
  });

  it.each([
    ["items", "A path starts with $"],
    ["$.items[", "Expected an index or a name"],
    ["$.items[0", "Expected ]"],
    ["$.items[?(@.a ==)]", "Expected a value"],
    ["$.items[?(1)]", "Expected a comparison"],
    ["$.items[?(@.a =~ /(/)]", "Invalid regular expression"],
    ["$.a b", "Unexpected text"],
  ])("rejects %s", (path, message) => {
    expect(() => queryJson(data, path)).toThrow(message);
  });

  it("writes indented JSON with big numbers as received", () => {
    const value = parseJson('{"a":[1.0,{}],"b":12345678901234567891}');
    expect(stringifyJson(value)).toBe(
      '{\n  "a": [\n    1.0,\n    {}\n  ],\n  "b": 12345678901234567891\n}',
    );
  });
});
