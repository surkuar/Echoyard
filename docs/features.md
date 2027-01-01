# Features

A complete tour of what Echoyard can do. For a quick overview, see the [README](../README.md).

## Contents

- [Building requests](#building-requests)
- [Authentication](#authentication)
- [Variables and environments](#variables-and-environments)
- [Testing and automation](#testing-and-automation)
- [Inspecting responses](#inspecting-responses)
- [Other protocols](#other-protocols)
- [Organising your work](#organising-your-work)
- [Import, export and code generation](#import-export-and-code-generation)
- [Mock servers](#mock-servers)
- [Network](#network)
- [Interface](#interface)

## Building requests

### Request builder

Method selector with colour-coded badges, a URL bar that highlights `{{variables}}` (green when defined, red when not; hover to see the value and which scope it comes from), and Params, Auth, Headers and Body tabs. Params, headers, form fields, auth fields and the raw body highlight `{{variables}}` the same way, and typing `{{` offers the variable names.

### Tabs

Open several requests at once. Each tab keeps its own draft, unsaved changes and last response. Opening a request that's already open switches to its tab, and an untouched new tab is reused instead of adding another. Close a tab with its × or a middle-click; if it has unsaved changes you're asked to save them first. Drag tabs to reorder them. Open tabs (drafts, not responses) are kept across reloads.

### Params

Params stay in sync with the URL both ways. Rows can be toggled, edited, deleted and dragged to reorder. Use **Bulk edit** on Params, Headers, `form-data` and `x-www-form-urlencoded` tables to edit entries as plain `key: value` lines (prefix disabled lines with `//`; file rows round-trip as `key: @file`).

### Headers

Headers with autocomplete for common names and values.

### Body

None, form-data (text or file fields), x-www-form-urlencoded, a binary file, raw JSON/XML/Text in a CodeMirror editor with syntax highlighting and a Beautify button (which keeps bare `{{variables}}` intact), or GraphQL.

### File uploads

Form-data rows can switch to File, and the binary body sends one file as is (up to 50 MB each). Picked files stay in memory only, so after a reload Echoyard asks you to choose them again. Postman, cURL, HAR and OpenAPI imports keep file fields and remind you to pick the files.

### GraphQL

A highlighted query editor and a JSON editor for variables, both accepting `{{variables}}`, sent as a `POST` of `{"query", "variables", "operationName"}`. With several named operations in the query you pick which one runs. Variables that aren't a JSON object are reported instead of sent. Postman import and export keep GraphQL bodies, and Insomnia and HAR imports recognise them. **Fetch schema** asks the server for its schema (an introspection query, with the request's auth and headers, but not its scripts); the query editor then suggests fields, arguments and types, and **Docs** browses them. The schema is kept until you reload, for that URL and environment.

### Cancel and timeout

While a request runs, Send turns into Cancel, which also stops the upstream request in the proxy. The Settings tab sets a timeout for the request (up to 120 s) and the default for all requests (30 s unless changed). For an event stream it covers only the wait for the response to start.

## Authentication

### Auth

No Auth, Bearer Token, Basic Auth, Digest Auth (MD5 and SHA-256), API Key (as a header or query param), AWS Signature v4, OAuth 1.0 or NTLM. The proxy handles Digest, AWS, OAuth 1.0 and NTLM: it answers the server's challenge, or signs the request as sent, and drops the credentials if a redirect leaves the original origin.

- **OAuth 1.0** signs with HMAC-SHA1, HMAC-SHA256 or PLAINTEXT, with a fresh nonce and timestamp on every send. The signature covers the URL, its query and an `x-www-form-urlencoded` body. The `oauth_*` parameters go in the Authorization header or the query. RSA-SHA1 isn't supported.
- **NTLM** runs the NTLMv2 handshake on one kept-alive connection, then sends the request on it. Write the user as `DOMAIN\user`, or fill in Domain. Through an HTTP proxy, NTLM works for `https://` APIs (the connection is tunnelled); plain `http://` through a proxy may not keep the connection.

Set auth once on a collection or folder (**Auth…** in its menu) and requests set to **Inherit from parent** use the nearest folder's auth, else the collection's. New requests added to a collection inherit by default, and the Auth tab shows where the auth comes from. Postman import and export keep folder and collection auth where it was set. Postman, Insomnia and cURL (`--ntlm`) imports bring OAuth 1.0 and NTLM in.

### OAuth 2.0

Client Credentials, Password and Authorization Code (with PKCE) grants, on a request, folder or collection. **Get token** on the Auth tab fetches one through the proxy; sending refreshes it when it has expired, and fetches one itself for the first two grants. For Authorization Code, register `http://localhost:3000/oauth/callback` (the address you use for Echoyard, plus `/oauth/callback`) with the server and sign in in the pop-up. Tokens are kept in this browser's `localStorage` (plain text), apart from requests: they are never in exports, workspace files or history. Settings, client secrets included, are saved like other auth. The command line can use the first two grants; WebSocket connections use a token you already have.

## Variables and environments

### Environments

Switch between Development, Staging, Production or your own, and manage their variables. Variables are resolved in the URL, params, headers, auth and body when you send. A value can use other variables, as in `baseUrl` = `https://{{host}}/v1`; they are filled in too, up to 10 levels deep, and a variable that refers back to itself is left as its `{{placeholder}}`. Built-in dynamic variables get a fresh value on every send: `{{$guid}}` (also `{{$uuid}}`, `{{$randomUUID}}`), `{{$timestamp}}` (Unix seconds), `{{$isoTimestamp}}` and `{{$randomInt}}` (0 to 999), plus about 100 fake-data variables with Postman's names, such as `{{$randomEmail}}`, `{{$randomFullName}}`, `{{$randomCity}}`, `{{$randomPrice}}`, `{{$randomDatePast}}` and `{{$randomLoremSentence}}`. Type `{{$` to see them all, and hover one to see what it gives. Postman import lists any `{{$…}}` it doesn't know. A variable of your own with the same name wins. Code snippets keep them as placeholders. Click the lock on a variable to make it **secret**: its value is masked in the UI, and left out of environment exports, backups, code snippets, Copy as cURL, HAR and OpenAPI exports unless you ask for it. Values are still stored in plain text in this browser's `localStorage`.

### Variable scopes

Besides the environment, variables can be **global** (Globals in the Environments manager), on a **collection** or **folder** (**Variables…** in its menu) or on a single **request** (its Variables tab). From lowest to highest priority: global, collection, environment, folder (the nearest wins), request, then values set by scripts. Secret variables work the same way in every scope. Postman import and export keep collection, folder and request variables where they were.

### Values from responses

**Set as variable** on a value in the JSON tree, a response header or a cookie saves it as a runtime, environment or collection variable, without a script. Keep **Set it again after every send of this request** ticked to make it a rule, listed under **Set from the response** in the Variables tab; the runner and command line apply these rules too. Names that look like tokens or passwords start out secret.

## Testing and automation

### Assertions

An Assertions tab checks the response after each send, with no code: a target (`res.status`, `res.responseTime`, `res.headers.<name>`, `res.cookies.<name>`, `res.body` or a JSON path such as `res.body.items[0].id`), an operator (`eq`, `neq`, `gt`, `lt`, `contains`, `matches`, `isDefined`, `isType`, `matchesSchema`) and an expected value that can use `{{variables}}`. Results show in the response's Tests tab, and history keeps the pass count.

**Add assertion** beside the status, a response header or a value in the unfiltered JSON tree pre-fills the target and expected value from that response. Choose equals, is defined, is of type or contains, and edit the expected value before adding the row to the current request. Expected values travel with the request, including exports, so don't put secrets in them. As in the Assertions editor, placeholders in expected values are substituted on send; Add assertion warns about them. A JSON key containing a variable placeholder cannot be picked as an exact literal target.

### JSON Schema

`matchesSchema` checks a value against a schema, written as JSON or held in a `{{variable}}`, and lists each mismatch with its path. It works in the app, the runner and the command line, and scripts have `assert.schema(value, schema)`. When importing OpenAPI, you can tick **Add assertions that check responses against their schemas**.

### Scripts

JavaScript run before a request and after its response, on the request, its folders or its collection; see [Request scripts](scripting.md).

### Collection runner

**Run…** in a collection's or folder's menu sends its requests in order and checks their assertions. Pick the environment, the number of iterations, a delay between requests and whether to stop at the first failure; untick requests to skip them and drag to reorder. A CSV or JSON data file runs one iteration per row, with its columns as `{{variables}}` that override every other scope. Requests go through the same path as Send (inherited auth, cookie jar, mocks). The results show each request's status, time, size and assertions, with totals; click one to see its response. Export the report as JSON or JUnit XML for CI. Runs stay out of History unless you tick **Add the requests to History**. A [script](scripting.md) can pass a value from one request to the next.

## Inspecting responses

### Response viewer

Status, time and size; a collapsible, searchable JSON tree; raw and pretty views with Ctrl/⌘+F search; copy to clipboard; response headers and parsed cookies. Images, PDFs, audio and video are previewed, and HTML can be previewed in a sandboxed frame with scripts off. **Save** downloads any response body, named from `Content-Disposition` or the URL. Bodies over 1 MB open in Raw, and big JSON trees start collapsed. The proxy reads at most 20 MB of a body (`ECHOYARD_MAX_RESPONSE_MB` changes it) and says when it cut one.

### JSONPath filter

Type a path such as `$.items[?(@.active)].id` above a JSON body to see only the matches, with their count and **Copy result**. It covers most of [RFC 9535](https://www.rfc-editor.org/rfc/rfc9535) (wildcards, `..`, slices and filters), plus `=~` for regular expressions and `.length`, and is remembered for each request.

### Compare responses

**Compare with…** on a response, or the same button on a History entry, shows two responses side by side: status, headers and body, with differences marked. It starts from the previous response to the same method and URL, and either side can be any response in History. JSON is pretty-printed with keys sorted first, so order and spacing don't count as differences.

### Timing breakdown

Hover or focus a response's time to see DNS lookup, TCP connect, TLS handshake, waiting (time to first byte) and download. History, HAR exports and the command line's JSON report keep these timings.

### Event streams

A `text/event-stream` response is shown as it arrives, with each event's time, name, id and data. **Cancel** closes the stream and keeps what came. The runner and command line read until the stream ends or for 30 s (`--stream-limit`), and History keeps the events up to its size limit.

### Response examples

**Save as example** keeps a response (status, headers and body) with its request. Examples are listed under the request in Collections, and **Create mock server** in a collection's or folder's menu makes a route from each one. Postman import and export and workspace files keep them, and OpenAPI import brings in the examples written in the spec. **An example's body is saved as it is**, so check it for tokens or personal data before sharing files.

## Other protocols

### WebSockets

Pick **WebSocket** as the method, or type a `ws://` or `wss://` URL, then **Connect**. Headers, auth (bearer, basic and API key), cookies, `{{variables}}` and the network settings apply to the handshake. The Message tab sends text or JSON (Ctrl/⌘+Enter), and the log shows what was sent and received with timestamps; click a message to see it formatted. The local server holds the connection, because a browser can't set headers on a WebSocket. Requests save to collections; the collection runner skips them, and they aren't added to History.

### gRPC

Pick **gRPC** as the method, or type a `grpc://` or `grpcs://` URL (host and port only). **Load methods** asks the server by reflection, or reads the `.proto` file whose path you give; the path is read on the machine running Echoyard. Pick a method and the Message tab starts from a JSON template of its request. **Send** makes a unary call, answered like a response: the status is the gRPC code, the headers are the metadata returned, assertions apply and it goes into History. **Start** opens a server, client or bidirectional stream as a message log, with **Finish sending** to close your side; streams aren't added to History. Metadata, auth (bearer, basic, OAuth 2.0 and API key in a header; a stream needs its OAuth token already), `{{variables}}`, the timeout (unary calls) and the network settings apply; a proxy must be `http://`. Digest, AWS, OAuth 1.0 and NTLM auth, scripts and the cookie jar don't apply. Requests save to collections, but the collection runner and command line skip them, and Postman, OpenAPI and HAR exports leave them out. Insomnia imports bring gRPC requests in.

## Organising your work

### Collections

A collapsible tree of collections and folders. Create, rename, duplicate, delete and drag items to reorganise them. Save with the Save button or Ctrl/⌘+S; an "Unsaved changes" marker shows when the open request differs from its saved copy.

### History

Every sent request with its method, URL, status, time and timestamp, grouped by day. Click one to reopen it with the response it got. Responses are saved in this browser's IndexedDB, unencrypted, with bodies cut at 1 MB (bigger binary bodies are left out); deleting or clearing history removes them, and they aren't part of backups or HAR exports.

### Search

Filter History by method, URL or status (`error` for failed requests), and Collections by request name or URL.

### Documentation

Write Markdown in a request's **Docs** tab, or **Docs…** in a collection's or folder's menu, with a preview. Raw HTML isn't rendered, and images show as links. **Export docs (HTML)** downloads a collection as one page with its folders, requests and docs; it includes URLs and the names of params and headers, but not their values. Workspace files, and Postman and OpenAPI import and export, keep descriptions; Insomnia imports bring them in.

## Import, export and code generation

### Import

One Import dialog takes a file (drop or choose), a URL or pasted text, detects the format, and previews what it found before adding anything: Postman collections and environments, OpenAPI 3.0/3.1 and Swagger 2.0 (JSON or YAML), Insomnia exports (v4 JSON and v5 YAML, with environments), HAR files saved from browser dev tools (a folder per host), Echoyard backups, and cURL commands (bash or Windows cmd, as browsers' "Copy as cURL" produce), which open as a new request. Files over 10 MB are refused.

### Postman import/export

Export any collection as Postman Collection v2.1 JSON, and import v2.0/v2.1 collections (folders, params, headers, auth and bodies), with warnings for anything unsupported.

### OpenAPI

An imported spec becomes a collection with a folder per tag and a request per operation, with parameters, example bodies (from examples or generated from schemas) and auth. Its server goes into a new environment as `baseUrl`, and path parameters and credentials become `{{variables}}`. Only local `$ref`s are followed. Any collection can also be exported as a basic OpenAPI 3.0 document in YAML or JSON.

**Sync with spec…** in a collection's menu brings in what changed in its spec. A spec imported from a URL is fetched again (through the proxy); for a file, choose the new version. The preview lists **Added**, **Changed** and **Removed** operations, and you tick what to apply:

- A changed request gets the params, headers, form and JSON body fields, auth, method and path the spec added, changed or removed, and nothing else. Your values, extra headers, scripts, assertions and docs stay, and where your own edit is in the way the preview says so and leaves it.
- Removed operations are kept unless you tick them. An operation you deleted from the collection is listed, but not ticked.
- With the schema assertions option, the assertions it made follow the spec too, unless you edited them.
- When a JSON body gains or loses a field, the whole body is written out again with its own indentation, so inline arrays may be spread over several lines. Your values, `{{variables}}` and numbers are kept as written.
- Changed descriptions, examples, servers and `required` flags aren't synced, and neither are the fields of XML or text bodies.

A collection from elsewhere, or from before this feature, can be linked by giving its spec's URL or file: requests are matched by method and path, and that first sync only adds. A request you made yourself for the same method and path is matched too, and can gain the spec's missing params, headers and body fields, so untick it in the preview if you don't want that. The URL is saved with the collection, also in workspace files, so put a token in it as a `{{variable}}`. `echoyard sync` does the same from the [command line](cli.md#sync-with-openapi-specs).

### History as HAR

The History tab's **Export as HAR** downloads the requests you sent as a HAR 1.2 file, with variables resolved, status and timing. Response headers and bodies aren't included.

### Environments and cURL out

Export any environment as a Postman environment file, or import one, from the Environments manager; copy any saved request as a cURL command from its menu.

### Backup and restore

Download everything (collections, environments, global variables, history and mock servers) as one versioned JSON file from the header's ⋯ menu. Restoring adds to what you have and never replaces or removes anything.

### Code snippets

A Code drawer that generates the current request as cURL, JavaScript (fetch), Python (requests), Node.js (axios, http), Go, Java (OkHttp, HttpClient), C#, PHP, Ruby, Swift, Kotlin, Rust, HTTPie, wget or PowerShell, with or without variables resolved. It remembers the last language you chose. File bodies are read from a file of the same name. Digest auth is included for cURL, Python, HTTPie and wget, NTLM for cURL, Python and wget, AWS Signature v4 for cURL and Python, and OAuth 1.0 for Python (`requests_oauthlib`); other snippets say when auth is missing.

## Mock servers

Create mock servers in the Mocks tab, each with routes such as `GET /users/:id` or `ANY /files/*`, a status, headers, a body and an optional delay. Bodies and header values can use `{{params.id}}`, `{{query.page}}`, `{{headers.x-key}}`, `{{body.field}}`, `{{$uuid}}`, `{{$timestamp}}`, `{{$isoDate}}` and the other dynamic variables. Pick a mock server for an environment and its requests are answered by the mock instead of the real API, optionally passing unmatched requests through. Click **Mock** on any response to turn it into a route.

## Network

### Cookie jar

Cookies that responses set (including during redirects) are kept per domain and path, following Domain, Path, Expires/Max-Age and Secure, and sent with later requests that match, unless the request has its own `Cookie` header or turns **Send cookies from the cookie jar** off in its Settings tab. The cookie button in the header opens a dialog to view, edit, add and delete them. The jar is kept in `localStorage` across reloads, and isn't included in backups.

### Proxy and certificates

The network button in the header sets how the server reaches APIs: an HTTP or HTTPS proxy (with a login and a no-proxy list, or taken from `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`), client certificates per host (PEM certificate and key, or PFX, with a passphrase) and an extra CA file. Paths are read on the server. A request's Settings tab can **skip the certificate check**; it is off by default, applies to that request's own origin only, and the response says so. cURL snippets then include `--insecure`.

## Interface

### Layout

Drag the divider to resize the sidebar, or hide it with the header button or Ctrl/⌘+B; on windows narrower than 1024 px it opens as a drawer. On windows 1280 px and wider, the header can put the request and response side by side. Dividers also work from the keyboard (arrow keys, Home, End, Enter to reset), and sizes are remembered.

### Themes

Light, Dark, or Auto (follows your OS setting and updates live).

### Keyboard shortcuts

By default, Ctrl/⌘+K opens the command palette, Ctrl/⌘+Enter sends the request, Ctrl/⌘+L focuses the URL bar and Ctrl/⌘+/ opens **Keyboard shortcuts**. In a code editor, Ctrl/⌘+/ still toggles a comment. If the browser takes the tab shortcuts, try Alt+T, Alt+W and Alt+PageDown/PageUp.

Open **Keyboard shortcuts** from the palette or the keyboard button in the header. Choose an action and press a combination with Ctrl, ⌘ or Alt to replace its keys. Escape cancels recording. If another action uses that combination, change or disable it first. You can disable an action, reset its keys or choose **Reset all**. The new bindings apply outside code editors. They stay in this browser and do not change workspace files.
