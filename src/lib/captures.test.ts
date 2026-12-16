import { describe, expect, it } from "vitest";
import {
  bodyTarget,
  captureValues,
  isSecretName,
  newCapture,
} from "./captures";
import type { ProxyResponse } from "./types";

const response: ProxyResponse = {
  ok: true,
  status: 201,
  statusText: "Created",
  headers: [["X-Request-Id", "r-1"]],
  cookies: [{ name: "sid", value: "abc", httpOnly: false, secure: false }],
  body: '{"data":{"token":"t0k","ids":[1,2],"big":12345678901234567891},"a.b":true}',
  bodyEncoding: "utf8",
  contentType: "application/json",
  sizeBytes: 80,
  timeMs: 5,
  url: "http://x",
};

describe("captureValues", () => {
  const take = (target: string) =>
    captureValues([newCapture({ name: "v", target })], response)[0]?.value;

  it("reads body paths, headers, cookies and the status", () => {
    expect(take("res.body.data.token")).toBe("t0k");
    expect(take("res.body.data.ids")).toBe("[1,2]");
    expect(take("res.body.data.big")).toBe("12345678901234567891");
    expect(take("res.headers.x-request-id")).toBe("r-1");
    expect(take("res.cookies.sid")).toBe("abc");
    expect(take("res.status")).toBe("201");
  });

  it("skips missing values and rows that are off or unfinished", () => {
    expect(
      captureValues(
        [
          newCapture({ name: "a", target: "res.body.nope" }),
          newCapture({ name: "b", target: "res.status", enabled: false }),
          newCapture({ name: "", target: "res.status" }),
          newCapture({ name: "c", target: "res.cookies.nope" }),
        ],
        response,
      ),
    ).toEqual([]);
  });

  it("treats token-like names as secret unless told otherwise", () => {
    const [a, b] = captureValues(
      [
        newCapture({ name: "authToken", target: "res.status" }),
        newCapture({ name: "password", target: "res.status", secret: false }),
      ],
      response,
    );
    expect([a.secret, b.secret]).toEqual([true, false]);
    expect(isSecretName("userId")).toBe(false);
  });
});

describe("bodyTarget", () => {
  it("writes paths that read back", () => {
    expect(bodyTarget(["data", "ids", 0])).toBe("res.body.data.ids[0]");
    const target = bodyTarget(["a.b"]);
    expect(target).toBe('res.body["a.b"]');
    expect(
      captureValues([newCapture({ name: "v", target })], response)[0].value,
    ).toBe("true");
  });
});
