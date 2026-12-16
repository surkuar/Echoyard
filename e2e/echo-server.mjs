// Tiny HTTP server that echoes the request back as JSON and sets two cookies.
import { createHash } from "node:crypto";
import http from "node:http";

const port = Number(process.argv[2] ?? 4600);

// A minimal OAuth 2.0 server: /oauth/authorize signs anyone in, and
// /oauth/token checks what a real one would.
const challenges = new Map();

function oauth(req, res, url, body) {
  if (url.pathname === "/oauth/authorize") {
    const code = `code-${challenges.size + 1}`;
    challenges.set(code, url.searchParams.get("code_challenge"));
    const back = new URL(url.searchParams.get("redirect_uri"));
    back.searchParams.set("code", code);
    back.searchParams.set("state", url.searchParams.get("state"));
    res.writeHead(302, { Location: back.toString() }).end();
    return;
  }
  const form = new URLSearchParams(body);
  const grant = form.get("grant_type");
  const proven =
    grant !== "authorization_code" ||
    createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url") === challenges.get(form.get("code"));
  res.writeHead(proven ? 200 : 400, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify(
      proven
        ? {
            access_token: `token-for-${grant}`,
            token_type: "bearer",
            expires_in: 3600,
          }
        : { error: "invalid_grant" },
    ),
  );
}

http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", `http://localhost:${port}`);
      // Events a little apart; with ?hold it stays open (#92).
      if (url.pathname === "/sse") {
        res.setHeader("Content-Type", "text/event-stream");
        res.write('event: greeting\nid: 1\ndata: {"hello":"world"}\n\n');
        setTimeout(() => {
          res.write("data: second\n\n");
          if (!url.searchParams.has("hold")) res.end();
        }, 300);
        return;
      }
      if (url.pathname.startsWith("/oauth/")) return oauth(req, res, url, body);
      const status = Number(url.searchParams.get("status") ?? 200);
      res.statusCode = status;
      res.setHeader("Set-Cookie", [
        "sid=abc123; Path=/; HttpOnly",
        "theme=dark; Max-Age=60; Secure; SameSite=Lax",
      ]);
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          method: req.method,
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          headers: req.headers,
          body,
        }),
      );
    });
  })
  .listen(port, () => console.log(`echo server on :${port}`));
