import { describe, expect, it } from "vitest";
import { toHar } from "../formats/har";
import { fromInsomnia } from "../formats/insomnia";
import { toOpenApi } from "../formats/openapi";
import { toPostman } from "../formats/postman";
import { runItems } from "../runner";
import type { CollectionFolder, CollectionRequest } from "../types";
import { methodBadge, newRequest } from "../utils";
import { requestFromContent, requestToContent } from "../workspace/format";
import { grpcCall } from "./request";

const request = newRequest({
  name: "Say hello",
  kind: "grpc",
  method: "POST",
  url: "grpc://{{host}}",
  grpc: {
    protoFile: "protos/greeter.proto",
    service: "greet.Greeter",
    method: "SayHello",
    methodType: "unary",
  },
  message: '{"name": "{{who}}"}',
  headers: [{ id: "h", key: "x-team", value: "a", enabled: true }],
  auth: { type: "bearer", token: "{{token}}" },
  timeoutMs: 1000,
  docs: "Greets.",
});

const collection: CollectionFolder = {
  id: "c",
  type: "folder",
  name: "API",
  children: [{ id: "r", type: "request", request }],
};

describe("gRPC requests (#98)", () => {
  it("fills in variables and turns auth into metadata", () => {
    const call = grpcCall(
      request,
      { host: "localhost:50051", who: "Ada", token: "t" },
      30_000,
    );
    expect(call).toMatchObject({
      url: "grpc://localhost:50051",
      message: '{"name": "Ada"}',
      service: "greet.Greeter",
      method: "SayHello",
      timeoutMs: 1000,
    });
    expect(call.metadata).toContainEqual(["x-team", "a"]);
    expect(call.metadata).toContainEqual(["Authorization", "Bearer t"]);
  });

  it("refuses auth gRPC can't carry", () => {
    const draft = {
      ...request,
      auth: {
        type: "apikey" as const,
        key: "k",
        value: "v",
        addTo: "query" as const,
      },
    };
    expect(() => grpcCall(draft, {}, 1)).toThrow("query string");
  });

  it("is written as an OpenCollection grpc file and read back", () => {
    const content = requestToContent("r", request, 2);
    expect(content.doc).toMatchObject({
      info: { name: "Say hello", type: "grpc", seq: 2 },
      grpc: {
        url: "grpc://{{host}}",
        method: "greet.Greeter/SayHello",
        methodType: "unary",
        protoFilePath: "protos/greeter.proto",
        metadata: [{ name: "x-team", value: "a" }],
        message: '{"name": "{{who}}"}',
        auth: { type: "bearer", token: "{{token}}" },
      },
      docs: "Greets.",
    });
    expect(content.doc).not.toHaveProperty("http");
    const read = requestFromContent("r", content, "r");
    expect(read).toMatchObject({
      kind: "grpc",
      grpc: request.grpc,
      message: request.message,
      timeoutMs: 1000,
      docs: "Greets.",
    });
  });

  it("keeps a list of messages, editing the selected one", () => {
    const existing = {
      grpc: {
        message: [
          { title: "a", message: "{}" },
          { title: "b", selected: true, message: "{}" },
        ],
      },
    };
    expect(requestToContent("r", request, 1, existing).doc.grpc).toMatchObject({
      message: [
        { title: "a", message: "{}" },
        { title: "b", selected: true, message: request.message },
      ],
    });
  });

  it("imports Insomnia v4 and v5 gRPC requests", () => {
    const fields = {
      name: "Hi",
      url: "grpcb.in:9000",
      protoMethodName: "/greet.Greeter/SayHello",
      body: { text: '{"name": "{{ _.who }}"}' },
      metadata: [{ name: "x-a", value: "1" }],
    };
    const v4 = fromInsomnia({
      _type: "export",
      __export_format: 4,
      resources: [
        { _id: "w", _type: "workspace", name: "API" },
        { _id: "g", _type: "grpc_request", parentId: "w", ...fields },
      ],
    });
    const v5 = fromInsomnia({
      type: "collection.insomnia.rest/5.0",
      collection: [{ ...fields, meta: { id: "greq_1" } }],
    });
    for (const result of [v4, v5]) {
      const node = result.collections[0].children[0] as CollectionRequest;
      expect(node.request).toMatchObject({
        kind: "grpc",
        url: "grpcb.in:9000",
        message: '{"name": "{{who}}"}',
        grpc: { service: "greet.Greeter", method: "SayHello" },
      });
      expect(result.warnings.join()).toContain("reflection");
    }
  });

  it("is left out of what can't describe it", () => {
    expect(toPostman(collection).item).toEqual([]);
    expect(toOpenApi(collection).warnings.join()).toContain("gRPC");
    expect(runItems(collection)).toEqual([]);
    const history = [
      { id: "1", sentAt: new Date().toISOString(), request, status: 0 },
    ];
    expect(toHar(history).log.entries).toEqual([]);
    expect(methodBadge(request).label).toBe("gRPC");
  });
});
