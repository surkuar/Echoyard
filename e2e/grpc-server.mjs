// A small gRPC server with reflection, for the end-to-end tests.
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";
import { ReflectionService } from "@grpc/reflection";
import { fileURLToPath } from "node:url";

const port = Number(process.argv[2] ?? 4602);
const definition = protoLoader.loadSync(
  fileURLToPath(
    new URL("../src/lib/__fixtures__/grpc/greeter.proto", import.meta.url),
  ),
  { keepCase: true, longs: String, enums: String, defaults: true },
);
const { greet } = grpc.loadPackageDefinition(definition);

const server = new grpc.Server();
server.addService(greet.Greeter.service, {
  SayHello(call, reply) {
    const [auth] = call.metadata.get("authorization");
    const signed = auth ? ` with ${auth}` : "";
    reply(null, { message: `Hello ${call.request.name}${signed}` });
  },
  Count(call) {
    for (const n of [1, 2, 3]) call.write({ message: `${n}` });
    call.end();
  },
  Collect(call, reply) {
    const names = [];
    call.on("data", (m) => names.push(m.name));
    call.on("end", () => reply(null, { message: names.join(",") }));
  },
  Chat(call) {
    call.on("data", (m) => call.write({ message: `re: ${m.name}` }));
    call.on("end", () => call.end());
  },
});
new ReflectionService(definition).addToServer(server);
server.bindAsync(
  `127.0.0.1:${port}`,
  grpc.ServerCredentials.createInsecure(),
  (error) => {
    if (error) throw error;
    console.log(`gRPC server on :${port}`);
  },
);
