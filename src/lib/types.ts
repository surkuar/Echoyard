export const HTTP_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
] as const;

export type HttpMethod = (typeof HTTP_METHODS)[number];

/**
 * A file picked for a request body. Only this description is saved; the
 * bytes stay in memory (see fileStore), so after a reload the file has to be
 * picked again.
 */
export interface FileRef {
  id: string;
  name: string;
  size: number;
  /** MIME type, "" if the browser didn't know. */
  type: string;
}

/** A row in any key-value editor (params, headers, form fields, env vars). */
export interface KeyValue {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
  description?: string;
  /**
   * Variables only: the value is masked in the UI and left out
   * of exports, backups and code snippets unless asked for.
   */
  secret?: boolean;
  /** Form-data rows only: "file" sends `file` instead of `value`. */
  type?: "text" | "file";
  file?: FileRef;
}

export type AuthConfig =
  | { type: "none" }
  /** Use the nearest folder's or collection's auth (see effectiveAuth). */
  | { type: "inherit" }
  | { type: "bearer"; token: string }
  | { type: "basic"; username: string; password: string }
  | { type: "apikey"; key: string; value: string; addTo: "header" | "query" }
  | DigestAuth
  | AwsAuth
  | OAuth2Auth
  | OAuth1Auth
  | NtlmAuth;

/** OAuth 1.0 (#142): the proxy signs the request as it is sent. */
export interface OAuth1Auth {
  type: "oauth1";
  consumerKey: string;
  consumerSecret: string;
  /** The access token and its secret; "" for a request-token call. */
  token: string;
  tokenSecret: string;
  signatureMethod: "HMAC-SHA1" | "HMAC-SHA256" | "PLAINTEXT";
  /** Sent as oauth_callback / oauth_verifier when set. */
  callback: string;
  verifier: string;
  /** Sent in the Authorization header only. */
  realm: string;
  /** Where the oauth_* parameters go. */
  addTo: "header" | "query";
}

/** NTLM (#142): the proxy runs the NTLMv2 handshake on one connection. */
export interface NtlmAuth {
  type: "ntlm";
  username: string;
  password: string;
  /** "" when the username is written DOMAIN\user, or none is needed. */
  domain: string;
  workstation: string;
}

/** OAuth 2.0 (#52): the settings; tokens are kept apart (see oauth2.ts). */
export interface OAuth2Auth {
  type: "oauth2";
  grant: "client_credentials" | "password" | "authorization_code";
  tokenUrl: string;
  /** Where the person signs in, for authorization_code. */
  authUrl: string;
  clientId: string;
  /** "" for a public client. */
  clientSecret: string;
  scope: string;
  audience: string;
  /** For the password grant. */
  username: string;
  password: string;
  /** How the client's credentials go to the token URL. */
  clientAuth: "basic" | "body";
}

/** Digest auth: the proxy answers the server's 401 challenge. */
export interface DigestAuth {
  type: "digest";
  username: string;
  password: string;
}

/** AWS Signature v4: the proxy signs the request as it is sent. */
export interface AwsAuth {
  type: "awsv4";
  accessKey: string;
  secretKey: string;
  /** For temporary credentials; "" otherwise. */
  sessionToken: string;
  /** "" means us-east-1. */
  region: string;
  service: string;
}

export type RawLanguage = "json" | "xml" | "text";

export interface GraphqlBody {
  query: string;
  /** JSON text, which may contain {{variables}}. "" sends none. */
  variables: string;
  /** Which operation to run when the query has several. */
  operationName: string;
}

export interface BodyConfig {
  mode: "none" | "form-data" | "urlencoded" | "raw" | "binary" | "graphql";
  raw: string;
  rawLanguage: RawLanguage;
  formData: KeyValue[];
  urlencoded: KeyValue[];
  /** The file sent as the whole body in "binary" mode. */
  binary?: FileRef;
  /** The query sent in "graphql" mode (#56). */
  graphql?: GraphqlBody;
}

/** A file in a request sent to the proxy. */
export interface ProxyFile {
  /** The form field name ("" for a binary body). */
  name: string;
  filename: string;
  contentType: string;
  /** Which file in the browser's fileStore. */
  fileId: string;
  /** The bytes, base64-encoded. Added just before sending. */
  base64?: string;
}

/** JavaScript run around sending (#47), in a sandbox. */
export interface Scripts {
  /** Before the request is sent. */
  pre?: string;
  /** After the response arrives. */
  post?: string;
}

/** A line a script wrote with console.log and friends. */
export interface ScriptLog {
  level: "log" | "info" | "warn" | "error";
  text: string;
}

export const GRPC_METHOD_TYPES = [
  "unary",
  "client-streaming",
  "server-streaming",
  "bidi-streaming",
] as const;
export type GrpcMethodType = (typeof GRPC_METHOD_TYPES)[number];

export interface GrpcConfig {
  /** A .proto file on the server; "" asks the server by reflection. */
  protoFile: string;
  service: string;
  method: string;
  methodType: GrpcMethodType;
}

/** A fully editable request, as shown in the request builder. */
export interface RequestDraft {
  id: string;
  name: string;
  method: HttpMethod;
  /** Set for a WebSocket (#57) or gRPC (#98) request instead of HTTP. */
  kind?: "websocket" | "grpc";
  /** A gRPC request's method; its metadata is `headers`. */
  grpc?: GrpcConfig;
  /** The WebSocket or gRPC message being written. */
  message?: string;
  url: string;
  params: KeyValue[];
  headers: KeyValue[];
  auth: AuthConfig;
  body: BodyConfig;
  /** Follow 3xx redirects (default true). Off shows the 3xx response itself. */
  followRedirects?: boolean;
  /** Give up after this many ms. Unset uses the default for all requests. */
  timeoutMs?: number;
  /** Send matching cookies from the cookie jar (default true, #25). */
  sendCookies?: boolean;
  /** Accept any TLS certificate from the server (default false, #59). */
  skipTlsVerify?: boolean;
  /** Checks run on the response after each send (#48). */
  assertions?: Assertion[];
  /** Scripts run before sending and after the response (#47). */
  scripts?: Scripts;
  /** Variables set from the response after each send (#89). */
  captures?: Capture[];
  /** Responses kept with the request (#88). */
  examples?: ResponseExample[];
  /** Markdown documentation (#93). */
  docs?: string;
  /** What the OpenAPI spec said about this request when last synced (#144). */
  spec?: SpecOperation;
  /** Variables for this request alone; they win over every other scope. */
  variables?: KeyValue[];
  /** Id of the collection item this draft was opened from or saved to. */
  savedId?: string;
}

/** Why an event stream stopped. */
export type StreamEnd = "closed" | "limit" | "size" | "cancelled" | "error";

/** A saved response of a request. */
export interface ResponseExample {
  id: string;
  name: string;
  status: number;
  statusText: string;
  headers: [string, string][];
  body: string;
}

export const CAPTURE_SCOPES = ["runtime", "environment", "collection"] as const;

export type CaptureScope = (typeof CAPTURE_SCOPES)[number];

/** A variable set from a value of the response. */
export interface Capture {
  id: string;
  enabled: boolean;
  name: string;
  /** As an assertion's target, e.g. res.body.data.token. */
  target: string;
  scope: CaptureScope;
  /** Unset, it follows the name. */
  secret?: boolean;
}

export const ASSERT_OPERATORS = [
  "eq",
  "neq",
  "gt",
  "lt",
  "contains",
  "matches",
  "isDefined",
  "isType",
  "matchesSchema",
] as const;
export type AssertOperator = (typeof ASSERT_OPERATORS)[number];

/** One row of the Assertions table, e.g. res.status eq 200. */
export interface Assertion {
  id: string;
  enabled: boolean;
  /** res.status, res.responseTime, res.headers.<name>, res.body or res.body.<path> */
  target: string;
  operator: AssertOperator;
  /** What to compare with; may contain {{variables}}. */
  expected: string;
}

/** The outcome of one assertion against a response. */
export interface TestResult {
  id: string;
  /** e.g. "res.status eq 200", with variables filled in. */
  name: string;
  passed: boolean;
  /** Why it failed, or what was checked. */
  message: string;
}

/** What the browser sends to /api/proxy (already interpolated). */
export interface ProxyRequest {
  method: HttpMethod;
  url: string;
  headers: [string, string][];
  body?:
    | { type: "text"; text: string }
    | { type: "urlencoded"; fields: [string, string][] }
    | {
        type: "form-data";
        fields: [string, string][];
        /** File fields, sent after the text fields. */
        files?: ProxyFile[];
      }
    | { type: "binary"; file: ProxyFile };
  timeoutMs?: number;
  /** Answer an event stream as it arrives (#92), not once it ends. */
  live?: boolean;
  /** How long an event stream that isn't live is read for. */
  streamLimitMs?: number;
  /** Follow 3xx redirects (default true). */
  followRedirects?: boolean;
  /** Don't check the certificate of the request's own origin. */
  insecure?: boolean;
  /**
   * Extra headers that carry credentials (e.g. an API key header). Like
   * Authorization and Cookie, they aren't sent on to another origin when a
   * redirect leaves the original one.
   */
  credentialHeaders?: string[];
  /** Auth the proxy applies itself, only on the request's own origin. */
  auth?: DigestAuth | AwsAuth | OAuth1Auth | NtlmAuth;
}

export interface ResponseCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite?: string;
}

/** A 3xx response the proxy followed on the way to the final response. */
export interface RedirectHop {
  status: number;
  statusText: string;
  url: string;
  location: string;
  cookies: ResponseCookie[];
}

/**
 * Where a response's time went, in ms (#94). A reused connection has no DNS,
 * TCP or TLS time.
 */
export interface ResponseTimings {
  dnsMs: number;
  connectMs: number;
  tlsMs: number;
  /** Waiting for the server, redirects included. */
  waitMs: number;
  downloadMs: number;
}

/** What /api/proxy returns. */
export interface ProxyResponse {
  /** Set for a text/event-stream response. */
  stream?: {
    /** When each event arrived, in ms from sending. */
    times: number[];
    /**
     * The events, parsed as they arrived, so the event log doesn't parse the
     * whole body again at each redraw (#109). Only in memory: not saved.
     */
    events?: { event: string; id: string; data: string }[];
    /** Why it stopped; unset while it is still open. */
    ended?: StreamEnd;
  };
  /** A saved example being shown, not a new response. */
  example?: string;
  ok: true;
  status: number;
  statusText: string;
  headers: [string, string][];
  cookies: ResponseCookie[];
  body: string;
  bodyEncoding: "utf8" | "base64";
  /**
   * The body's bytes as sent (base64), kept when a text body was decoded
   * from a charset other than UTF-8, so saving it writes the same bytes.
   */
  rawBody?: string;
  contentType: string;
  sizeBytes: number;
  /**
   * Set when the body was cut at the proxy's size limit: `body` and
   * `sizeBytes` hold only the first part. `limitBytes` is the limit.
   */
  truncated?: { limitBytes: number; contentLength?: number };
  timeMs: number;
  timings?: ResponseTimings;
  url: string;
  /** Redirects followed before this response, oldest first. */
  redirects?: RedirectHop[];
  /** Cookies set by Digest auth challenges, each paired with the URL that set it. */
  challengeCookies?: { cookie: ResponseCookie; url: string }[];
  /** A gRPC answer (#98): `status` is its code, 0 meaning OK. */
  grpc?: boolean;
  /** The server's certificate was not checked. */
  insecure?: boolean;
  /** Set by the app when the request was answered by a mock server. */
  mock?: { server: string; route?: string };
  /** Set by the app: the request's assertions checked against this response. */
  tests?: TestResult[];
  /** Set by the app: what the request's scripts logged. */
  logs?: ScriptLog[];
  /** Set on a response reopened from History: when it was received. */
  savedAt?: string;
  /** Set on a saved response whose body was too big to keep in full. */
  cutForHistory?: boolean;
}

export interface ProxyError {
  ok: false;
  error: string;
  timeMs: number;
  /** What the request's scripts logged before it failed. */
  logs?: ScriptLog[];
  /** Set on a response reopened from History: when it was received. */
  savedAt?: string;
}

export type ProxyResult = ProxyResponse | ProxyError;

export interface Environment {
  id: string;
  name: string;
  variables: KeyValue[];
  /** Send this environment's requests to a mock server instead. */
  mock?: EnvironmentMock;
}

export interface EnvironmentMock {
  /** The mock server to use; null means mocking is off. */
  serverId: string | null;
  /** Send requests that no mock route matches to the real API. */
  passthrough: boolean;
}

/** A route on a mock server: what to answer for a method and path. */
export interface MockRoute {
  id: string;
  name: string;
  enabled: boolean;
  /** "ANY" matches every method. */
  method: HttpMethod | "ANY";
  /** e.g. /users/:id or /files/* */
  path: string;
  status: number;
  headers: KeyValue[];
  body: string;
  bodyLanguage: RawLanguage;
  delayMs: number;
}

/** A set of mock routes served at /api/mock/<slug>/... */
export interface MockServer {
  id: string;
  name: string;
  slug: string;
  routes: MockRoute[];
}

/**
 * An OpenAPI operation as a request was imported from it (#144). Comparing it
 * with a newer spec tells the spec's changes from the user's own edits.
 */
export interface SpecOperation {
  method: HttpMethod;
  /** As in the spec, e.g. /users/{id} */
  path: string;
  operationId?: string;
  /** Names of the query params and headers. */
  query: string[];
  headers: string[];
  /** The kind of auth, e.g. "bearer" or "apikey:header:X-Key". */
  auth: string;
  /** The body's media type, and the fields its schema or example has. */
  body?: { type: string; fields: string[] };
  /** Hash of the response schema, when it became an assertion. */
  schema?: string;
}

/** The OpenAPI document a collection was imported from (#144). */
export interface SpecSource {
  /** Where to read it again; may contain {{variables}}. */
  url?: string;
  /** The file's name, when it was a file. */
  file?: string;
  /** Hash of the document's text. */
  hash: string;
  /**
   * The operations it had ("GET /users/{id}"), so one that was deleted from
   * the collection isn't offered again as new.
   */
  operations: string[];
  /** Whether responses are checked against their schemas. */
  schemaAssertions?: boolean;
}

/** A saved request inside a collection. Its name is `request.name`. */
export interface CollectionRequest {
  id: string;
  type: "request";
  request: RequestDraft;
}

/** A folder. Top-level folders are collections. */
export interface CollectionFolder {
  id: string;
  type: "folder";
  name: string;
  /** Markdown documentation (#93). */
  docs?: string;
  children: CollectionNode[];
  /**
   * Auth for requests inside that are set to Inherit. Unset (or Inherit) on
   * a folder passes its parent's on; unset on a collection means no auth.
   */
  auth?: AuthConfig;
  /** Variables for requests inside (collection or folder scope, #55). */
  variables?: KeyValue[];
  /** Scripts run around every request inside, before the request's own. */
  scripts?: Scripts;
  /** Collections only: the OpenAPI spec it is kept in sync with (#144). */
  source?: SpecSource;
}

export type CollectionNode = CollectionFolder | CollectionRequest;

export interface HistoryEntry {
  id: string;
  sentAt: string;
  request: RequestDraft;
  status?: number;
  timeMs?: number;
  timings?: ResponseTimings;
  error?: string;
  /** True when a mock server answered. */
  mocked?: boolean;
  /** True when the raw body was too big to keep, so it was left out. */
  bodyDropped?: boolean;
  /** How many assertions passed, when the request had any. */
  tests?: { passed: number; total: number };
}
