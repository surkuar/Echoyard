// A tiny WebSocket echo server for the tests: no dependencies, text frames
// only. It greets with the headers it got, then echoes what it is sent, and
// closes when told "bye".
import { createHash } from "node:crypto";
import http from "node:http";

const port = Number(process.argv[2] ?? 4601);

/** An unmasked text (1) or close (8) frame. */
function frame(opcode, payload) {
  const length = payload.length;
  const head =
    length < 126
      ? Buffer.from([0x80 | opcode, length])
      : Buffer.from([0x80 | opcode, 126, length >> 8, length & 255]);
  return Buffer.concat([head, payload]);
}

export function createSocketServer() {
  const server = http.createServer((req, res) => {
    res.statusCode = 401;
    res.end("WebSocket only");
  });
  server.on("upgrade", (req, socket) => {
    if (req.url.startsWith("/refuse"))
      return socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    const accept = createHash("sha1")
      .update(
        `${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`,
      )
      .digest("base64");
    const protocol = req.headers["sec-websocket-protocol"]?.split(",")[0];
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\nConnection: Upgrade\r\n" +
        (protocol ? `Sec-WebSocket-Protocol: ${protocol}\r\n` : "") +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    const say = (text) => socket.write(frame(1, Buffer.from(text)));
    const close = (code) => {
      const body = Buffer.alloc(2);
      body.writeUInt16BE(code);
      socket.end(frame(8, body));
    };
    say(JSON.stringify({ path: req.url, headers: req.headers }));

    let pending = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      // Client frames are masked; the tests send less than 64 KB at a time.
      while (pending.length >= 6) {
        let length = pending[1] & 127;
        let at = 2;
        if (length === 126) {
          length = pending.readUInt16BE(2);
          at = 4;
        }
        if (pending.length < at + 4 + length) return;
        const mask = pending.subarray(at, at + 4);
        const data = Buffer.from(pending.subarray(at + 4, at + 4 + length));
        data.forEach((_, i) => (data[i] ^= mask[i % 4]));
        const opcode = pending[0] & 15;
        pending = pending.subarray(at + 4 + length);
        if (opcode === 8) return socket.end(frame(8, data));
        if (data.toString() === "bye") return close(1000);
        say(data.toString());
      }
    });
    socket.on("error", () => {});
  });
  return server;
}

if (process.argv[1]?.endsWith("socket-server.mjs"))
  createSocketServer().listen(port, () =>
    console.log(`socket server on :${port}`),
  );
