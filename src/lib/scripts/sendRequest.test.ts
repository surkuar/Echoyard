import { describe, expect, it } from "vitest";
import { fromPostmanScript } from "../formats/postmanScripts";
import {
  runScript,
  SCRIPT_MAX_REQUESTS,
  type ScriptHttpRequest,
  type ScriptInput,
  type ScriptSend,
} from "./sandbox";

const input = (): ScriptInput => ({
  request: { method: "GET", url: "http://x", headers: [] },
  env: { name: "dev", variables: { base: "http://api" } },
  vars: { base: "http://api" },
});

/** Answers after a tick with what it was sent. */
function server() {
  const seen: ScriptHttpRequest[] = [];
  const send: ScriptSend = async (request) => {
    seen.push(request);
    await new Promise((r) => setTimeout(r, 5));
    if (request.url.endsWith("/down")) throw new Error("Could not connect.");
    return {
      status: 200,
      statusText: "OK",
      headers: { "x-a": "1" },
      body: JSON.stringify({ token: `t${seen.length}` }),
      responseTime: 5,
    };
  };
  return { seen, send };
}

describe("sendRequest", () => {
  it("waits for the answer and fills in variables", async () => {
    const { seen, send } = server();
    const out = await runScript(
      `vars.set("path", "login");
       const r = await sendRequest({
         method: "post", url: "{{base}}/{{path}}", body: { user: "a" },
       });
       env.set("token", r.json().token);
       console.log(r.status, r.getHeader("X-A"));`,
      input(),
      send,
    );
    expect(out.error).toBeUndefined();
    expect(out.env).toEqual({ token: "t1" });
    expect(out.logs.map((l) => l.text)).toEqual(["200 1"]);
    expect(seen[0]).toEqual({
      method: "POST",
      url: "http://api/login",
      headers: [["Content-Type", "application/json"]],
      body: '{"user":"a"}',
    });
  });

  it("runs an imported pm.sendRequest callback before finishing", async () => {
    const { seen, send } = server();
    const { code, disabled } = fromPostmanScript(
      `pm.sendRequest({
         url: "{{base}}/a",
         header: [{ key: "X-B", value: "2" }],
         body: { mode: "urlencoded", urlencoded: [{ key: "q", value: "a b" }] },
       }, (err, res) => pm.environment.set("t", res.json().token));`,
    );
    expect(disabled).toBe(false);
    const out = await runScript(code, input(), send);
    expect(out.env).toEqual({ t: "t1" });
    expect(seen[0].body).toBe("q=a%20b");
    expect(seen[0].headers[0]).toEqual(["X-B", "2"]);
  });

  it("encodes query variables like Send and sends form-data (#106)", async () => {
    const { seen, send } = server();
    const out = await runScript(
      `vars.set("v", "a&admin=true");
       vars.set("p", "x?y");
       await sendRequest("{{base}}/{{p}}?q={{v}}#{{v}}");
       await sendRequest({
         url: "{{base}}/f", method: "POST",
         header: [{ key: "Content-Type", value: "multipart/form-data" }],
         body: { mode: "formdata", formdata: [
           { key: "a", value: "{{p}}" },
           { key: "off", value: "1", disabled: true },
         ] },
       });`,
      input(),
      send,
    );
    expect(out.error).toBeUndefined();
    expect(seen[0].url).toBe(
      "http://api/x%3Fy?q=a%26admin%3Dtrue#a&admin=true",
    );
    const type = seen[1].headers.find(([k]) => k === "Content-Type")![1];
    const boundary = type.split("boundary=")[1];
    expect(type).toMatch(/^multipart\/form-data; boundary=/);
    expect(seen[1].headers).toHaveLength(1);
    expect(seen[1].body).toBe(
      `--${boundary}\r\nContent-Disposition: form-data; name="a"\r\n\r\nx?y\r\n--${boundary}--\r\n`,
    );
  });

  it("refuses files in form-data with a clear error (#106)", async () => {
    const { seen, send } = server();
    const out = await runScript(
      `await sendRequest({ url: "{{base}}", body: { mode: "formdata",
         formdata: [{ key: "f", type: "file", src: "/tmp/a" }] } });`,
      input(),
      send,
    );
    expect(out.error).toContain("can't send files in form-data");
    expect(seen).toEqual([]);
  });

  it("reports failures, thrown or from a callback", async () => {
    const { send } = server();
    const thrown = await runScript(
      `await sendRequest("{{base}}/down");`,
      input(),
      send,
    );
    expect(thrown.error).toContain("Could not connect");
    const inCallback = await runScript(
      `sendRequest("{{base}}/down", (err) => { throw new Error(err.message) });`,
      input(),
      send,
    );
    expect(inCallback.error).toBe("Could not connect.");
    const none = await runScript(`await sendRequest("http://a")`, input());
    expect(none.error).toContain("can't be sent");
  });

  it("limits how many it sends, and how long code runs", async () => {
    const { seen, send } = server();
    const many = await runScript(
      `for (let i = 0; i < 30; i++) await sendRequest("http://a");`,
      input(),
      send,
    );
    expect(many.error).toContain("at most");
    expect(seen).toHaveLength(SCRIPT_MAX_REQUESTS);
    const loop = await runScript(
      `await sendRequest("http://a"); while (true) {}`,
      input(),
      send,
    );
    expect(loop.error).toContain("more than 2 seconds");
  }, 20_000);

  it("notices a promise that never settles", async () => {
    const out = await runScript(`await new Promise(() => {})`, input());
    expect(out.error).toContain("never happens");
  });
});
