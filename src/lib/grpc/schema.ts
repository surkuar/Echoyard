/**
 * The message types of a gRPC server (#98), from a .proto file or by server
 * reflection, and the JSON form of its messages. Server only.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import * as grpc from "@grpc/grpc-js";
import protobuf from "protobufjs";
import "protobufjs/ext/descriptor";
import { LosslessNumber, parseJson, type Json } from "../jsonTree";
import type { GrpcMethodType } from "../types";
import type { GrpcServiceInfo } from "./types";

/** Field names stay as the .proto writes them. */
const DECODE: protobuf.IConversionOptions = {
  longs: String,
  enums: String,
  bytes: String,
  defaults: true,
  arrays: true,
  objects: true,
};

export async function rootFromProto(file: string): Promise<protobuf.Root> {
  const main = path.resolve(file);
  // Only .proto files: a parse error quotes the text it choked on.
  if (path.extname(main).toLowerCase() !== ".proto")
    throw new Error("Choose a file ending in .proto.");
  if (!existsSync(main)) throw new Error(`There's no file "${file}".`);

  const root = new protobuf.Root();
  root.resolvePath = (origin, target) => {
    // google/protobuf/*.proto come with the library.
    if (path.isAbsolute(target) || Object.hasOwn(protobuf.common, target))
      return target;
    // Imports are written from an include directory, often one further up.
    let dir = path.dirname(origin || main);
    for (;;) {
      const found = path.join(dir, target);
      if (existsSync(found)) return found;
      const up = path.dirname(dir);
      if (up === dir) return path.join(path.dirname(main), target);
      dir = up;
    }
  };
  await root.load(main, { keepCase: true });
  root.resolveAll();
  return root;
}

// ---------- reflection ----------

const REFLECTION = protobuf.parse(
  `syntax = "proto3";
  message Request {
    oneof ask {
      string file_by_filename = 3;
      string file_containing_symbol = 4;
      string list_services = 7;
    }
  }
  message Response {
    Files file_descriptor_response = 4;
    Services list_services_response = 6;
    Failure error_response = 7;
  }
  message Files { repeated bytes file_descriptor_proto = 1; }
  message Services { repeated Service service = 1; }
  message Service { string name = 1; }
  message Failure { int32 error_code = 1; string error_message = 2; }`,
  { keepCase: true },
).root;

interface ReflectionResponse {
  file_descriptor_response?: { file_descriptor_proto: Uint8Array[] };
  list_services_response?: { service: { name: string }[] };
  error_response?: { error_message: string };
}

const VERSIONS = ["v1", "v1alpha"];

interface Descriptor {
  name: string;
  dependency?: string[];
}
interface DescriptorExt {
  FileDescriptorProto: protobuf.Type;
}
const descriptors = () =>
  (protobuf as unknown as { descriptor?: DescriptorExt }).descriptor ??
  // The extension registers itself on the light build's root.
  (protobuf.roots.default as unknown as { google: { protobuf: DescriptorExt } })
    .google.protobuf;

async function reflect(
  client: grpc.Client,
  version: string,
  metadata: grpc.Metadata,
  deadline: Date,
): Promise<protobuf.Root> {
  const Request = REFLECTION.lookupType("Request");
  const Response = REFLECTION.lookupType("Response");
  const call = client.makeBidiStreamRequest<object, ReflectionResponse>(
    `/grpc.reflection.${version}.ServerReflection/ServerReflectionInfo`,
    (value) => Buffer.from(Request.encode(Request.fromObject(value)).finish()),
    (bytes) => Response.decode(bytes) as unknown as ReflectionResponse,
    metadata,
    { deadline },
  );
  // Answers come in the order asked.
  const waiting: {
    resolve: (r: ReflectionResponse) => void;
    reject: (e: Error) => void;
  }[] = [];
  let failed: Error | undefined;
  call.on("data", (r: ReflectionResponse) => waiting.shift()?.resolve(r));
  const fail = (error: Error) => {
    failed ??= error;
    for (const w of waiting.splice(0)) w.reject(failed);
  };
  call.on("error", fail);
  call.on("end", () => fail(new Error("The reflection stream ended early.")));
  const ask = (request: object) =>
    new Promise<ReflectionResponse>((resolve, reject) => {
      if (failed) return reject(failed);
      waiting.push({ resolve, reject });
      call.write(request);
    });

  try {
    const listed = await ask({ list_services: "*" });
    const services = (listed.list_services_response?.service ?? [])
      .map((s) => s.name)
      .filter((name) => !name.startsWith("grpc.reflection."));

    const FileProto = descriptors().FileDescriptorProto;
    const files = new Map<string, Descriptor>();
    const add = (response: ReflectionResponse) => {
      if (response.error_response)
        throw new Error(response.error_response.error_message);
      for (const bytes of response.file_descriptor_response
        ?.file_descriptor_proto ?? []) {
        const file = FileProto.decode(bytes) as unknown as Descriptor;
        files.set(file.name, file);
      }
    };
    for (const name of services)
      add(await ask({ file_containing_symbol: name }));
    for (;;) {
      const missing = [...files.values()]
        .flatMap((f) => f.dependency ?? [])
        .find((d) => !files.has(d));
      if (!missing) break;
      add(await ask({ file_by_filename: missing }));
      if (!files.has(missing))
        throw new Error(`The server didn't send ${missing}.`);
    }
    const fromDescriptor = (
      protobuf.Root as unknown as {
        fromDescriptor: (set: { file: Descriptor[] }) => protobuf.Root;
      }
    ).fromDescriptor;
    const root = fromDescriptor({ file: [...files.values()] });
    root.resolveAll();
    restoreMaps(root);
    return root;
  } finally {
    call.end();
  }
}

/** Descriptors spell a map as a list of entries; make it a map again. */
function restoreMaps(namespace: protobuf.NamespaceBase) {
  for (const child of namespace.nestedArray) {
    if ("nestedArray" in child) restoreMaps(child as protobuf.NamespaceBase);
    if (!(child instanceof protobuf.Type)) continue;
    for (const field of [...child.fieldsArray]) {
      const entry = field.resolvedType;
      if (!field.repeated || !(entry instanceof protobuf.Type)) continue;
      const options = entry.options as Record<string, unknown> | undefined;
      const { key, value } = entry.fields;
      if (!(options?.mapEntry ?? options?.map_entry) || !key || !value)
        continue;
      child.remove(field);
      const map = new protobuf.MapField(
        field.name,
        field.id,
        key.type,
        value.resolvedType?.fullName ?? value.type,
      );
      child.add(map);
      map.resolve();
    }
  }
}

export async function rootFromReflection(
  client: grpc.Client,
  metadata: grpc.Metadata,
  deadline: Date,
): Promise<protobuf.Root> {
  for (const version of VERSIONS) {
    try {
      return await reflect(client, version, metadata, deadline);
    } catch (err) {
      const e = err as grpc.ServiceError;
      if (e.code !== grpc.status.UNIMPLEMENTED) {
        throw new Error(
          e.code === undefined
            ? e.message
            : `Server reflection failed: ${grpc.status[e.code]}: ${e.details}`,
        );
      }
    }
  }
  throw new Error(
    "This server doesn't support reflection. Give the path of its .proto file.",
  );
}

// ---------- services and messages ----------

export function methodType(method: protobuf.Method): GrpcMethodType {
  if (method.requestStream)
    return method.responseStream ? "bidi-streaming" : "client-streaming";
  return method.responseStream ? "server-streaming" : "unary";
}

function sample(field: protobuf.Field, seen: Set<protobuf.Type>): unknown {
  const type = field.resolvedType;
  if (type instanceof protobuf.Enum) return Object.keys(type.values)[0] ?? 0;
  if (type instanceof protobuf.Type) return skeleton(type, seen);
  if (field.type === "string" || field.type === "bytes") return "";
  if (field.type === "bool") return false;
  return field.type.endsWith("64") ? "0" : 0;
}

/** Every field once, so the shape of the message can be seen. */
function skeleton(
  type: protobuf.Type,
  seen = new Set<protobuf.Type>(),
): Record<string, unknown> {
  // A type inside itself ends here.
  if (seen.has(type)) return {};
  seen.add(type);
  const out: Record<string, unknown> = {};
  const chosen = new Set<protobuf.OneOf>();
  for (const field of type.fieldsArray) {
    field.resolve();
    // Only one of a oneof's fields can be set.
    if (field.partOf && field.partOf.oneof.length > 1) {
      if (chosen.has(field.partOf)) continue;
      chosen.add(field.partOf);
    }
    const value = sample(field, seen);
    out[field.name] = field.map
      ? { key: value }
      : field.repeated
        ? [value]
        : value;
  }
  seen.delete(type);
  return out;
}

export function describeServices(root: protobuf.Root): GrpcServiceInfo[] {
  const services: GrpcServiceInfo[] = [];
  const visit = (namespace: protobuf.NamespaceBase) => {
    for (const child of namespace.nestedArray) {
      if (child instanceof protobuf.Service) {
        services.push({
          name: child.fullName.replace(/^\./, ""),
          methods: child.methodsArray.map((m) => {
            m.resolve();
            return {
              name: m.name,
              type: methodType(m),
              template: JSON.stringify(
                skeleton(m.resolvedRequestType!),
                null,
                2,
              ),
            };
          }),
        });
      } else if ("nestedArray" in child) visit(child as protobuf.NamespaceBase);
    }
  };
  visit(root);
  return services;
}

export function findMethod(root: protobuf.Root, service: string, name: string) {
  let found: protobuf.Service;
  try {
    found = root.lookupService(service);
  } catch {
    throw new Error(`The server has no service "${service}".`);
  }
  const method = found.methods[name];
  if (!method) throw new Error(`${service} has no method "${name}".`);
  method.resolve();
  return {
    path: `/${found.fullName.replace(/^\./, "")}/${method.name}`,
    type: methodType(method),
    input: method.resolvedRequestType!,
    output: method.resolvedResponseType!,
  };
}

const isRecord = (v: Json): v is Record<string, Json> =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  !(v instanceof LosslessNumber);

/** One value of a field, checked; protobufjs would quietly make it 0 or "". */
function convert(field: protobuf.Field, value: Json, at: string): unknown {
  const wrong = (expected: string): never => {
    throw new Error(`"${at}" should be ${expected}.`);
  };
  const type = field.resolvedType;
  if (type instanceof protobuf.Type) return checked(type, value, at);
  const text =
    value instanceof LosslessNumber ? value.source : String(value ?? "");
  if (type instanceof protobuf.Enum) {
    if (typeof value === "string" && Object.hasOwn(type.values, value))
      return value;
    if (typeof value === "number" && Number.isInteger(value)) return value;
    return wrong(`one of ${Object.keys(type.values).join(", ")}`);
  }
  if (field.type === "string")
    return typeof value === "string" ? value : wrong("a string");
  if (field.type === "bytes")
    return typeof value === "string" ? value : wrong("a base64 string");
  if (field.type === "bool")
    return typeof value === "boolean" ? value : wrong("true or false");
  const number = typeof value !== "boolean" && text.trim() !== "";
  if (field.type === "float" || field.type === "double")
    return number && (text === "NaN" || !Number.isNaN(Number(text)))
      ? Number(text)
      : wrong("a number");
  if (!number || !/^-?\d+$/.test(text)) return wrong("a whole number");
  // 64-bit numbers stay text, so no digits are lost.
  return field.type.endsWith("64") ? text : Number(text);
}

function checked(type: protobuf.Type, value: Json, at: string): object {
  if (!isRecord(value))
    throw new Error(
      at ? `"${at}" should be an object.` : "The message should be an object.",
    );
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    const where = at ? `${at}.${key}` : key;
    if (!Object.hasOwn(type.fields, key))
      throw new Error(
        `${type.fullName.replace(/^\./, "")} has no field "${key}".`,
      );
    if (item === null) continue;
    const field = type.fields[key];
    field.resolve();
    if (field.map) {
      if (!isRecord(item)) throw new Error(`"${where}" should be an object.`);
      out[key] = Object.fromEntries(
        Object.entries(item).map(([k, v]) => [
          k,
          convert(field, v, `${where}.${k}`),
        ]),
      );
    } else if (field.repeated) {
      if (!Array.isArray(item)) throw new Error(`"${where}" should be a list.`);
      out[key] = item.map((v, i) => convert(field, v, `${where}[${i}]`));
    } else out[key] = convert(field, item, where);
  }
  return out;
}

export function encodeMessage(type: protobuf.Type, json: string): Buffer {
  let value: Json;
  try {
    value = json.trim() ? parseJson(json) : {};
  } catch (err) {
    throw new Error(`The message isn't valid JSON. ${(err as Error).message}`);
  }
  return Buffer.from(
    type.encode(type.fromObject(checked(type, value, ""))).finish(),
  );
}

export const decodeMessage = (type: protobuf.Type, bytes: Buffer): string =>
  JSON.stringify(type.toObject(type.decode(bytes), DECODE), null, 2);
