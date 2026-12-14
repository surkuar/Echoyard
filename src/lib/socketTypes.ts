/** WebSocket connections through the local server (#57). */

/** What the browser posts to /api/ws to open a connection. */
export interface SocketRequest {
  /** ws:, wss:, http: or https: */
  url: string;
  headers: [string, string][];
  /** Give up connecting after this many ms. */
  timeoutMs?: number;
  /** Don't check the server's certificate. */
  insecure?: boolean;
}

/** One line of the relay's reply, a JSON object per line. */
export type SocketEvent =
  | { type: "open"; id: string; protocol: string; at: string }
  | {
      type: "message";
      /** The text, or base64 of a binary message. */
      data: string;
      binary: boolean;
      /** The whole message's size in bytes. */
      size: number;
      /** Set when `data` holds only the first part. */
      truncated?: boolean;
      at: string;
    }
  | { type: "error"; error: string; at: string }
  | { type: "close"; code: number; reason: string; at: string };
