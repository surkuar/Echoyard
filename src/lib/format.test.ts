import { describe, expect, it } from "vitest";
import { beautify, beautifyJson, beautifyXml } from "./format";

describe("beautifyJson", () => {
  it("pretty-prints JSON", () => {
    expect(beautifyJson('{"a":1,"b":[true,null]}')).toEqual({
      ok: true,
      text: '{\n  "a": 1,\n  "b": [\n    true,\n    null\n  ]\n}',
    });
  });

  it("keeps bare {{variables}} and variables inside strings", () => {
    const out = beautifyJson('{"id":{{userId}},"name":"{{name}}"}');
    expect(out).toEqual({
      ok: true,
      text: '{\n  "id": {{userId}},\n  "name": "{{name}}"\n}',
    });
  });

  it("reports invalid JSON", () => {
    const out = beautifyJson("{bad");
    expect(out.ok).toBe(false);
  });

  it("leaves empty input alone", () => {
    expect(beautifyJson("  ")).toEqual({ ok: true, text: "  " });
  });
});

describe("beautifyXml", () => {
  it("indents nested elements and keeps text inline", () => {
    expect(
      beautifyXml('<?xml version="1.0"?><a><b>hi</b><c/><d><e>1</e></d></a>'),
    ).toEqual({
      ok: true,
      text: '<?xml version="1.0"?>\n<a>\n  <b>hi</b>\n  <c/>\n  <d>\n    <e>1</e>\n  </d>\n</a>',
    });
  });

  it("rejects text that isn't XML", () => {
    expect(beautifyXml("hello").ok).toBe(false);
  });
});

describe("beautify", () => {
  it("passes plain text through", () => {
    expect(beautify("x", "text")).toEqual({ ok: true, text: "x" });
  });
});
