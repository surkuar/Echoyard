/** Server-Sent Events (#92): reading them, and following a live one. */
import type { ProxyResponse, ProxyResult, StreamEnd } from "./types";

export const isEventStream = (contentType: string): boolean =>
  /^\s*text\/event-stream\b/i.test(contentType);

export interface SseEvent {
  event: string;
  id: string;
  data: string;
}

/** Events out of a stream's text, fed in pieces as it arrives. */
export class SseParser {
  private rest = "";
  private event = "";
  private data: string[] = [];
  private id = "";
  private started = false;

  push(text: string): SseEvent[] {
    if (!this.started && text.length > 0) {
      this.started = true;
      if (text.startsWith("\uFEFF")) text = text.slice(1);
    }
    let buffer = this.rest + text;
    // A CR at the end may be half of a CRLF.
    const held = buffer.endsWith("\r") ? "\r" : "";
    if (held) buffer = buffer.slice(0, -1);
    const lines = buffer.split(/\r\n|\r|\n/);
    this.rest = lines.pop()! + held;
    const out: SseEvent[] = [];
    for (const line of lines) {
      if (line === "") {
        const joined = this.data.join("\n");
        if (this.data.length && joined !== "")
          out.push({
            event: this.event || "message",
            id: this.id,
            data: joined,
          });
        this.event = "";
        this.data = [];
        continue;
      }
      const colon = line.indexOf(":");
      // A line starting with a colon is a comment.
      if (colon === 0) continue;
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "data") this.data.push(value);
      else if (field === "event") this.event = value;
      else if (field === "id") this.id = value;
    }
    return out;
  }
}

export const parseSse = (text: string): SseEvent[] =>
  new SseParser().push(text);

/** What /api/proxy sends, a line each, while a stream is open. */
export type LiveMessage =
  | { type: "head"; result: ProxyResponse }
  | { type: "chunk"; text: string; at: number }
  | ({ type: "end"; ended: StreamEnd } & Pick<
      ProxyResponse,
      "sizeBytes" | "timeMs" | "timings" | "truncated"
    >);

/** How often, at most, a busy stream redraws. */
const PROGRESS_MS = 100;

/**
 * Follow a live response to its end. `onProgress` is given what has arrived
 * so far; aborting `signal` ends the stream and keeps it.
 */
export async function readLiveResponse(
  response: Response,
  onProgress: (partial: ProxyResponse) => void,
  signal?: AbortSignal,
): Promise<ProxyResult> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  const times: number[] = [];
  const events: SseEvent[] = [];
  let buffered = "";
  let body = "";
  let result: ProxyResponse | undefined;
  let ended: StreamEnd | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const snapshot = (): ProxyResponse => ({
    ...result!,
    body,
    stream: {
      times: times.slice(),
      events: events.slice(),
      ...(ended ? { ended } : {}),
    },
  });
  const progress = () => {
    timer ??= setTimeout(() => {
      timer = undefined;
      onProgress(snapshot());
    }, PROGRESS_MS);
  };

  const take = (message: LiveMessage) => {
    if (message.type === "head") {
      result = message.result;
      onProgress(snapshot());
    } else if (message.type === "chunk") {
      body += message.text;
      for (const event of parser.push(message.text)) {
        events.push(event);
        times.push(message.at);
      }
      result = { ...result!, timeMs: message.at };
      progress();
    } else {
      const { sizeBytes, timeMs, timings, truncated } = message;
      ended = message.ended;
      result = {
        ...result!,
        sizeBytes,
        timeMs,
        ...(timings ? { timings } : {}),
        ...(truncated ? { truncated } : {}),
      };
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffered += decoder.decode(value, { stream: true });
      const lines = buffered.split("\n");
      buffered = lines.pop()!;
      for (const line of lines) if (line) take(JSON.parse(line) as LiveMessage);
    }
  } catch (err) {
    if (!result) throw err;
    ended = signal?.aborted ? "cancelled" : "error";
  } finally {
    clearTimeout(timer);
  }
  if (!result)
    return { ok: false, error: "The stream ended early.", timeMs: 0 };
  // The server may report the break before the abort reaches this end.
  if (signal?.aborted) ended = "cancelled";
  ended ??= "error";
  if (ended === "cancelled" || ended === "error")
    result = { ...result, sizeBytes: new TextEncoder().encode(body).length };
  return snapshot();
}
