// Tiny HTTP server that echoes the request back as JSON and sets two cookies.
import http from "node:http";

const port = Number(process.argv[2] ?? 4600);

http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", `http://localhost:${port}`);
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
