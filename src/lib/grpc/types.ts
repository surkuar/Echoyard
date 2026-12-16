/** gRPC requests (#98), as the browser and the server describe them. */
import type { GrpcMethodType } from "../types";

/** Where to connect, and how to learn the server's methods. */
export interface GrpcTarget {
  /** grpc://host:port, grpcs://host:port, or host:port without TLS. */
  url: string;
  /** A .proto file on the server; "" asks the server by reflection. */
  protoFile: string;
  metadata: [string, string][];
  timeoutMs?: number;
  /** Don't check the server's certificate. */
  insecure?: boolean;
}

export interface GrpcCall extends GrpcTarget {
  /** e.g. "helloworld.Greeter". */
  service: string;
  method: string;
  /** The request message as JSON ("" is an empty one). */
  message: string;
}

export interface GrpcMethodInfo {
  name: string;
  type: GrpcMethodType;
  /** An example request message, as JSON. */
  template: string;
}

export interface GrpcServiceInfo {
  name: string;
  methods: GrpcMethodInfo[];
}
