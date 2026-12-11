import { describe, expect, it } from "vitest";
import {
  dispositionFilename,
  previewKind,
  responseBytes,
  responseDataUrl,
  responseFilename,
} from "./responseFile";

const res = (
  url: string,
  contentType: string,
  headers: [string, string][] = [],
) => ({ url, contentType, headers });

describe("previewKind", () => {
  it.each([
    ["image/png", "image"],
    ["image/svg+xml; charset=utf-8", "image"],
    ["application/pdf", "pdf"],
    ["audio/mpeg", "audio"],
    ["video/mp4", "video"],
    ["text/html; charset=utf-8", "html"],
    ["application/json", null],
    ["", null],
  ])("%s -> %s", (ct, kind) => {
    expect(previewKind(ct)).toBe(kind);
  });
});

describe("dispositionFilename", () => {
  it("reads quoted, bare and RFC 5987 names", () => {
    expect(dispositionFilename('attachment; filename="a b.pdf"')).toBe(
      "a b.pdf",
    );
    expect(dispositionFilename("attachment; filename=report.csv")).toBe(
      "report.csv",
    );
    expect(
      dispositionFilename(
        "attachment; filename=\"fallback.txt\"; filename*=UTF-8''r%C3%A9sum%C3%A9.txt",
      ),
    ).toBe("résumé.txt");
    expect(dispositionFilename("inline")).toBeUndefined();
  });
});

describe("responseFilename", () => {
  it("prefers Content-Disposition and drops any folders", () => {
    expect(
      responseFilename(
        res("https://x.test/download", "application/pdf", [
          ["Content-Disposition", 'attachment; filename="../../etc/passwd"'],
        ]),
      ),
    ).toBe("passwd.pdf");
  });

  it("falls back to the URL's last path part, adding an extension", () => {
    expect(
      responseFilename(res("https://x.test/files/logo?size=2", "image/png")),
    ).toBe("logo.png");
    expect(responseFilename(res("https://x.test/a/b.jpeg", "image/jpeg"))).toBe(
      "b.jpeg",
    );
    expect(responseFilename(res("https://x.test/", "application/json"))).toBe(
      "response.json",
    );
    expect(responseFilename(res("https://x.test/", "x/unknown"))).toBe(
      "response",
    );
  });
});

describe("response bytes and data URLs", () => {
  it("decodes base64 bodies and encodes text as UTF-8", () => {
    expect([
      ...responseBytes({ body: "iVBORw==", bodyEncoding: "base64" }),
    ]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect([...responseBytes({ body: "é", bodyEncoding: "utf8" })]).toEqual([
      0xc3, 0xa9,
    ]);
  });

  it("builds data URLs for previews", () => {
    expect(
      responseDataUrl({
        body: "iVBORw==",
        bodyEncoding: "base64",
        contentType: "image/png",
      }),
    ).toBe("data:image/png;base64,iVBORw==");
    expect(
      responseDataUrl({
        body: "<svg/>",
        bodyEncoding: "utf8",
        contentType: "image/svg+xml; charset=utf-8",
      }),
    ).toBe("data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E");
  });
});
