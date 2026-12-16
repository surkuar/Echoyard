"use client";

import { Loader2, Send, Sparkles } from "lucide-react";
import { isStreaming } from "@/lib/grpc/request";
import type { GrpcConfig } from "@/lib/types";
import type { VariableMap } from "@/lib/variables";
import { useAppStore } from "@/store/useAppStore";
import { grpcSchemaKey, useGrpcStore } from "@/store/useGrpcStore";
import { useSocketStore } from "@/store/useSocketStore";
import CodeEditor from "@/components/ui/CodeEditor";

const EMPTY: GrpcConfig = {
  protoFile: "",
  service: "",
  method: "",
  methodType: "unary",
};

const button =
  "flex items-center gap-1 rounded-md border border-line-strong px-2 py-1 hover:bg-hover disabled:opacity-60";

/** Choose a gRPC method and write its message (#98). */
export default function GrpcEditor({ variables }: { variables: VariableMap }) {
  const draft = useAppStore((s) => s.draft);
  const updateDraft = useAppStore((s) => s.updateDraft);
  const environmentId = useAppStore((s) => s.activeEnvironmentId);
  const schema = useGrpcStore(
    (s) => s.schemas[grpcSchemaKey(draft, environmentId)],
  );
  const load = useGrpcStore((s) => s.load);
  const send = useSocketStore((s) => s.send);
  const finish = useSocketStore((s) => s.finish);
  const session = useSocketStore((s) => s.sessions[draft.id]);
  const config = draft.grpc ?? EMPTY;
  const message = draft.message ?? "";
  // A server stream takes its one message as it starts.
  const sendsMore =
    config.methodType === "client-streaming" ||
    config.methodType === "bidi-streaming";
  const open = session?.status === "open";
  const sending = open && sendsMore && !session.finished;

  const methods = (schema?.services ?? []).flatMap((s) =>
    s.methods.map((m) => ({ ...m, service: s.name })),
  );
  const value = config.method ? `${config.service}/${config.method}` : "";
  const known = methods.find((m) => `${m.service}/${m.name}` === value);

  const choose = (chosen: string) => {
    const next = methods.find((m) => `${m.service}/${m.name}` === chosen);
    if (!next) return;
    // Keep what was written; only a template is replaced by the next one.
    const untouched = !message.trim() || message === known?.template;
    updateDraft({
      grpc: {
        ...config,
        service: next.service,
        method: next.name,
        methodType: next.type,
      },
      ...(untouched ? { message: next.template } : {}),
    });
  };

  return (
    <div
      className="flex h-full min-h-64 flex-col gap-2 text-xs"
      // Before the editor, which would add a line.
      onKeyDownCapture={(e) => {
        if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
        if (!isStreaming(draft)) return;
        e.preventDefault();
        e.stopPropagation();
        if (sending) void send(draft);
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={config.protoFile}
          onChange={(e) =>
            updateDraft({ grpc: { ...config, protoFile: e.target.value } })
          }
          placeholder="Path of a .proto file on the server (empty: ask the server by reflection)"
          aria-label="Proto file"
          spellCheck={false}
          className="min-w-48 flex-1 rounded-md border border-line-strong bg-panel px-2 py-1 font-mono outline-none focus:border-brand-500"
        />
        <button
          type="button"
          onClick={() => void load(draft)}
          disabled={schema?.loading || (!draft.url && !config.protoFile)}
          className={button}
        >
          {schema?.loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Load methods
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={value}
          onChange={(e) => choose(e.target.value)}
          aria-label="gRPC method"
          className="min-w-0 flex-1 rounded-md border border-line-strong bg-panel px-2 py-1 font-mono outline-none focus:border-brand-500"
        >
          <option value="">
            {methods.length ? "Choose a method" : "Load the methods first"}
          </option>
          {value && !known && <option value={value}>{value}</option>}
          {(schema?.services ?? []).map((s) => (
            <optgroup key={s.name} label={s.name}>
              {s.methods.map((m) => (
                <option key={m.name} value={`${s.name}/${m.name}`}>
                  {m.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {config.method && (
          <span className="rounded-full bg-hover px-2 py-0.5 text-muted">
            {config.methodType}
          </span>
        )}
      </div>
      {schema?.error && (
        <p role="alert" className="text-rose-600 dark:text-rose-400">
          {schema.error}
        </p>
      )}
      <div className="min-h-24 flex-1 overflow-hidden rounded-md border border-line">
        <CodeEditor
          variables={variables}
          value={message}
          onChange={(text) => updateDraft({ message: text || undefined })}
          language="json"
          placeholder={'The request message as JSON, e.g. {"name": "Ada"}'}
          aria-label="Message"
        />
      </div>
      <div className="flex items-center justify-end gap-2">
        {known && (
          <button
            type="button"
            onClick={() => updateDraft({ message: known.template })}
            className={button}
          >
            <Sparkles className="h-3.5 w-3.5" />
            Use template
          </button>
        )}
        {sendsMore && (
          <>
            <button
              type="button"
              onClick={() => void finish(draft)}
              disabled={!sending}
              className={button}
            >
              Finish sending
            </button>
            <button
              type="button"
              onClick={() => void send(draft)}
              disabled={!sending}
              title="Send the message (Ctrl/⌘+Enter)"
              className="flex items-center gap-1 rounded-md bg-brand-600 px-3 py-1 font-medium text-white hover:bg-brand-700 disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" />
              Send message
            </button>
          </>
        )}
      </div>
    </div>
  );
}
