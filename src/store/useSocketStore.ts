"use client";

import { create } from "zustand";
import type { SocketEvent } from "@/lib/socketTypes";
import type { RequestDraft } from "@/lib/types";
import { uid } from "@/lib/utils";
import { interpolate } from "@/lib/variables";
import { selectTabs, useAppStore } from "./useAppStore";

/**
 * The open WebSocket connections and their message logs (#57), one per request
 * draft. Nothing here is saved: a reload closes every connection.
 */

export type SocketStatus = "connecting" | "open" | "closed";

export interface LogEntry {
  id: string;
  kind: "sent" | "received" | "info" | "error";
  text: string;
  at: string;
  /** The text is base64. */
  binary?: boolean;
  size?: number;
  truncated?: boolean;
}

export interface SocketSession {
  status: SocketStatus;
  log: LogEntry[];
  /** The server's id for the connection, while open. */
  serverId?: string;
  /** Where its messages go: the WebSocket relay or a gRPC call's. */
  base?: string;
  /** A gRPC call that has been told no more messages are coming. */
  finished?: boolean;
}

/** Older entries are dropped from a log beyond this. */
export const MAX_LOG = 1000;

interface SocketState {
  sessions: Record<string, SocketSession>;
  connect: (draft: RequestDraft) => Promise<void>;
  disconnect: (draftId: string) => void;
  /** Send `draft`'s message, with {{variables}} filled in. */
  send: (draft: RequestDraft) => Promise<void>;
  /** Tell a gRPC call that no more messages are coming. */
  finish: (draft: RequestDraft) => Promise<void>;
  clear: (draftId: string) => void;
}

const connections = new Map<string, AbortController>();

export const useSocketStore = create<SocketState>()((set, get) => {
  const update = (draftId: string, fn: (s: SocketSession) => SocketSession) => {
    set((state) => {
      const session = state.sessions[draftId] ?? { status: "closed", log: [] };
      return { sessions: { ...state.sessions, [draftId]: fn(session) } };
    });
  };

  const log = (
    draftId: string,
    entry: Omit<LogEntry, "id" | "at"> & { at?: string },
  ) =>
    update(draftId, (s) => ({
      ...s,
      log: [
        ...s.log,
        { id: uid(), at: new Date().toISOString(), ...entry },
      ].slice(-MAX_LOG),
    }));

  const closed = (draftId: string) =>
    update(draftId, (s) => ({ ...s, status: "closed", serverId: undefined }));

  const onEvent = (draftId: string, event: SocketEvent) => {
    switch (event.type) {
      case "open":
        update(draftId, (s) => ({ ...s, status: "open", serverId: event.id }));
        log(draftId, {
          kind: "info",
          text: event.protocol
            ? `Connected (subprotocol ${event.protocol})`
            : "Connected",
          at: event.at,
        });
        break;
      case "message": {
        const { data: text, binary, size, truncated, at } = event;
        log(draftId, {
          kind: "received",
          text,
          binary,
          size,
          truncated,
          at,
        });
        break;
      }
      case "error":
        log(draftId, { kind: "error", text: event.error, at: event.at });
        break;
      case "close":
        log(draftId, {
          kind: "info",
          text: `Closed (${event.code}${event.reason ? `: ${event.reason}` : ""})`,
          at: event.at,
        });
        closed(draftId);
        break;
    }
  };

  /** Read the relay's JSON lines until it ends. */
  const read = async (draftId: string, body: ReadableStream<Uint8Array>) => {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const lines = (pending + decoder.decode(value, { stream: true })).split(
        "\n",
      );
      pending = lines.pop()!;
      for (const line of lines)
        onEvent(draftId, JSON.parse(line) as SocketEvent);
    }
  };

  return {
    sessions: {},

    connect: async (draft) => {
      const id = draft.id;
      if (connections.has(id)) return;
      const controller = new AbortController();
      connections.set(id, controller);
      const grpc = draft.kind === "grpc";
      const base = grpc ? "/api/grpc/stream" : "/api/ws";
      update(id, (s) => ({
        ...s,
        status: "connecting",
        base,
        finished: false,
      }));
      try {
        const app = useAppStore.getState();
        const request = grpc
          ? app.grpcRequest(draft, true)
          : app.socketRequest(draft);
        log(id, {
          kind: "info",
          text:
            "service" in request
              ? `Calling ${request.service}/${request.method} at ${request.url}`
              : `Connecting to ${request.url}`,
        });
        // A server stream's one message goes with the call.
        if (
          "message" in request &&
          draft.grpc?.methodType === "server-streaming"
        )
          log(id, { kind: "sent", text: request.message || "{}" });
        const res = await fetch(base, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
          signal: controller.signal,
        });
        if (!res.ok || !res.body)
          throw new Error((await res.json()).error as string);
        await read(id, res.body);
      } catch (err) {
        if (!controller.signal.aborted)
          log(id, { kind: "error", text: (err as Error).message });
      } finally {
        // A newer connection for this draft may have taken over.
        if (connections.get(id) === controller) {
          connections.delete(id);
          closed(id);
        }
      }
    },

    disconnect: (draftId) => {
      const controller = connections.get(draftId);
      if (!controller) return;
      connections.delete(draftId);
      // Ending the request makes the server close the socket.
      controller.abort();
      log(draftId, { kind: "info", text: "Disconnected" });
      closed(draftId);
    },

    send: async (draft) => {
      const session = get().sessions[draft.id];
      if (session?.status !== "open") return;
      const text = interpolate(
        draft.message ?? "",
        useAppStore.getState().socketVariables(draft),
      );
      try {
        const res = await fetch(`${session.base}/${session.serverId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data: text }),
        });
        if (!res.ok) throw new Error((await res.json()).error as string);
        log(draft.id, { kind: "sent", text });
      } catch (err) {
        log(draft.id, {
          kind: "error",
          text: `Not sent. ${(err as Error).message}`,
        });
      }
    },

    finish: async (draft) => {
      const session = get().sessions[draft.id];
      if (session?.status !== "open") return;
      update(draft.id, (s) => ({ ...s, finished: true }));
      const res = await fetch(`${session.base}/${session.serverId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ end: true }),
      });
      log(
        draft.id,
        res.ok
          ? { kind: "info", text: "Finished sending" }
          : { kind: "error", text: (await res.json()).error as string },
      );
    },

    clear: (draftId) => update(draftId, (s) => ({ ...s, log: [] })),
  };
});

// Close the connection of a draft that no tab holds any more, and forget it.
useAppStore.subscribe((state, previous) => {
  if (state.tabs === previous.tabs && state.draft.id === previous.draft.id)
    return;
  const open = new Set(selectTabs(state).map((t) => t.draft.id));
  const { sessions, disconnect } = useSocketStore.getState();
  const gone = Object.keys(sessions).filter((id) => !open.has(id));
  if (!gone.length) return;
  gone.forEach(disconnect);
  useSocketStore.setState((s) => ({
    sessions: Object.fromEntries(
      Object.entries(s.sessions).filter(([id]) => open.has(id)),
    ),
  }));
});
