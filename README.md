# Echoyard

[![CI](https://github.com/surkuar/Echoyard/actions/workflows/ci.yml/badge.svg)](https://github.com/surkuar/Echoyard/actions/workflows/ci.yml)

**Echoyard** is a web-based API testing client (in the spirit of Postman) built with **Next.js 16, React 19, TypeScript, Tailwind CSS 4, Zustand and Lucide icons**.

![Workspace](https://raw.githubusercontent.com/surkuar/Echoyard/main/docs/screenshot.png)

## Getting started

Run it with Node.js 22.19 or later and open http://localhost:3000:

```bash
npx echoyard
```

Or install it once with `npm install -g echoyard` and run `echoyard`. Options: `--port 4000`, and `--host 0.0.0.0` to listen beyond this machine (it listens on 127.0.0.1 by default). Mock servers and settings are saved in `.echoyard` in the folder you start it from.

Or run it with Docker:

```bash
docker run --rm -p 127.0.0.1:3000:3000 -v echoyard-data:/data ghcr.io/surkuar/echoyard
```

- Mock servers and settings are kept in the `/data` volume.
- `localhost` inside the container is the container itself. To test an API running on your machine, use `http://host.docker.internal:<port>` (on Linux, add `--add-host=host.docker.internal:host-gateway`).
- Echoyard only answers requests addressed to `localhost`. To open it by another name or IP (another machine, a Compose service name), add `-e ECHOYARD_ALLOWED_HOSTS=myhost`.
- Files the server reads (client certificates, CA files, `.proto` files, a [workspace folder](#workspace-folder)) must be mounted, for example `-v "$PWD/my-api:/workspace" -e ECHOYARD_WORKSPACE_DIR=/workspace`.
- `docker build -t echoyard .` builds the image from a checkout.

### Development

```bash
npm install
npm run dev
# open http://localhost:3000
```

## Scripts

| Command                           | What it does                                                             |
| --------------------------------- | ------------------------------------------------------------------------ |
| `npm run dev`                     | Start the dev server                                                     |
| `npm run watch`                   | Re-run type checks and Vitest unit tests as you edit (Ctrl+C stops both) |
| `npm run build` / `npm start`     | Production build (the server and the CLI, as published) and server       |
| `npm run lint`                    | ESLint (fails on warnings)                                               |
| `npm run typecheck`               | Generate Next.js route types, then `tsc --noEmit`                        |
| `npm run format` / `format:check` | Prettier (with Tailwind class sorting)                                   |
| `npm test` / `test:coverage`      | Vitest unit tests, with coverage thresholds                              |
| `npm run test:e2e`                | Playwright end-to-end tests (run `npm run build` first)                  |

## CI

Every push and pull request runs these GitHub Actions checks:

- **Format, lint and type-check:** Prettier, ESLint, TypeScript
- **Unit tests:** Vitest with coverage (report uploaded as an artifact)
- **Build and end-to-end tests:** production build, then Playwright against a local echo server
- **Dependency audit:** `npm audit` on production dependencies
- **npm package and Docker image:** packs the package, checks it holds no source, installs it and starts it; builds and starts the image
- **CodeQL:** security analysis on `main`, pull requests and weekly

Dependabot opens weekly update PRs for npm packages and GitHub Actions.

## Features

- **Tabs:** open several requests at once. Each tab keeps its own draft, unsaved changes and last response. Opening a request that's already open switches to its tab, and an untouched new tab is reused instead of adding another. Close a tab with its × or a middle-click; if it has unsaved changes you're asked to save them first. Drag tabs to reorder them. Open tabs (drafts, not responses) are kept across reloads.
- **Collection runner:** **Run…** in a collection's or folder's menu sends its requests in order and checks their assertions. Pick the environment, the number of iterations, a delay between requests and whether to stop at the first failure; untick requests to skip them and drag to reorder. A CSV or JSON data file runs one iteration per row, with its columns as `{{variables}}` that override every other scope. Requests go through the same path as Send (inherited auth, cookie jar, mocks). The results show each request's status, time, size and assertions, with totals; click one to see its response. Export the report as JSON or JUnit XML for CI. Runs stay out of History unless you tick **Add the requests to History**. A [script](#request-scripts) can pass a value from one request to the next.
- **Request builder:** method selector with colour-coded badges, a URL bar that highlights `{{variables}}` (green when defined, red when not; hover to see the value and which scope it comes from), and Params, Auth, Headers and Body tabs. Params, headers, form fields, auth fields and the raw body highlight `{{variables}}` the same way, and typing `{{` offers the variable names.
- **Cancel and timeout:** while a request runs, Send turns into Cancel, which also stops the upstream request in the proxy. The Settings tab sets a timeout for the request (up to 120 s) and the default for all requests (30 s unless changed). For an event stream it covers only the wait for the response to start.
- **Params** stay in sync with the URL both ways. Rows can be toggled, edited, deleted and dragged to reorder.
- **Auth:** No Auth, Bearer Token, Basic Auth, Digest Auth (MD5 and SHA-256), API Key (as a header or query param) or AWS Signature v4. The proxy handles Digest and AWS: it answers the server's challenge, or signs the request as sent, and drops the credentials if a redirect leaves the original origin. Set auth once on a collection or folder (**Auth…** in its menu) and requests set to **Inherit from parent** use the nearest folder's auth, else the collection's. New requests added to a collection inherit by default, and the Auth tab shows where the auth comes from. Postman import and export keep folder and collection auth where it was set.
- **OAuth 2.0:** Client Credentials, Password and Authorization Code (with PKCE) grants, on a request, folder or collection. **Get token** on the Auth tab fetches one through the proxy; sending refreshes it when it has expired, and fetches one itself for the first two grants. For Authorization Code, register `http://localhost:3000/oauth/callback` (the address you use for Echoyard, plus `/oauth/callback`) with the server and sign in in the pop-up. Tokens are kept in this browser's `localStorage` (plain text), apart from requests: they are never in exports, workspace files or history. Settings, client secrets included, are saved like other auth. The command line can use the first two grants; WebSocket connections use a token you already have.
- **Headers** with autocomplete for common names and values.
- **Body:** none, form-data (text or file fields), x-www-form-urlencoded, a binary file, raw JSON/XML/Text in a CodeMirror editor with syntax highlighting and a Beautify button (which keeps bare `{{variables}}` intact), or GraphQL.
- **GraphQL:** a highlighted query editor and a JSON editor for variables, both accepting `{{variables}}`, sent as a `POST` of `{"query", "variables", "operationName"}`. With several named operations in the query you pick which one runs. Variables that aren't a JSON object are reported instead of sent. Postman import and export keep GraphQL bodies, and Insomnia and HAR imports recognise them. **Fetch schema** asks the server for its schema (an introspection query, with the request's auth and headers, but not its scripts); the query editor then suggests fields, arguments and types, and **Docs** browses them. The schema is kept until you reload, for that URL and environment.
- **File uploads:** form-data rows can switch to File, and the binary body sends one file as is (up to 50 MB each). Picked files stay in memory only, so after a reload Echoyard asks you to choose them again. Postman, cURL, HAR and OpenAPI imports keep file fields and remind you to pick the files.
- **Assertions:** an Assertions tab checks the response after each send, with no code: a target (`res.status`, `res.responseTime`, `res.headers.<name>`, `res.cookies.<name>`, `res.body` or a JSON path such as `res.body.items[0].id`), an operator (`eq`, `neq`, `gt`, `lt`, `contains`, `matches`, `isDefined`, `isType`, `matchesSchema`) and an expected value that can use `{{variables}}`. Results show in the response's Tests tab, and history keeps the pass count.
- **JSON Schema:** `matchesSchema` checks a value against a schema, written as JSON or held in a `{{variable}}`, and lists each mismatch with its path. It works in the app, the runner and the command line, and scripts have `assert.schema(value, schema)`. When importing OpenAPI, you can tick **Add assertions that check responses against their schemas**.
- **Values from responses:** **Set as variable** on a value in the JSON tree, a response header or a cookie saves it as a runtime, environment or collection variable, without a script. Keep **Set it again after every send of this request** ticked to make it a rule, listed under **Set from the response** in the Variables tab; the runner and command line apply these rules too. Names that look like tokens or passwords start out secret.
- **Scripts:** JavaScript run before a request and after its response, on the request, its folders or its collection; see [Request scripts](#request-scripts).
- **Environments:** switch between Development, Staging, Production or your own, and manage their variables. Variables are resolved in the URL, params, headers, auth and body when you send. Built-in dynamic variables get a fresh value on every send: `{{$guid}}` (also `{{$uuid}}`, `{{$randomUUID}}`), `{{$timestamp}}` (Unix seconds), `{{$isoTimestamp}}` and `{{$randomInt}}` (0 to 999). A variable of your own with the same name wins. Code snippets keep them as placeholders. Click the lock on a variable to make it **secret**: its value is masked in the UI, and left out of environment exports, backups, code snippets, Copy as cURL, HAR and OpenAPI exports unless you ask for it. Values are still stored in plain text in this browser's `localStorage`.
- **Variable scopes:** besides the environment, variables can be **global** (Globals in the Environments manager), on a **collection** or **folder** (**Variables…** in its menu) or on a single **request** (its Variables tab). From lowest to highest priority: global, collection, environment, folder (the nearest wins), request, then values set by scripts. Secret variables work the same way in every scope. Postman import and export keep collection, folder and request variables where they were.
- **Collections:** a collapsible tree of collections and folders. Create, rename, duplicate, delete and drag items to reorganise them. Save with the Save button or Ctrl/⌘+S; an "Unsaved changes" marker shows when the open request differs from its saved copy.
- **History:** every sent request with its method, URL, status, time and timestamp, grouped by day. Click one to reopen it with the response it got. Responses are saved in this browser's IndexedDB, unencrypted, with bodies cut at 1 MB (bigger binary bodies are left out); deleting or clearing history removes them, and they aren't part of backups or HAR exports.
- **Search:** filter History by method, URL or status (`error` for failed requests), and Collections by request name or URL.
- **Code snippets:** a Code drawer that generates the current request as cURL, JavaScript (fetch), Python (requests), Node.js (axios, http), Go, Java (OkHttp, HttpClient), C#, PHP, Ruby, Swift, Kotlin, Rust, HTTPie, wget or PowerShell, with or without variables resolved. It remembers the last language you chose. File bodies are read from a file of the same name. Digest auth is included for cURL, Python, HTTPie and wget, and AWS Signature v4 for cURL and Python; other snippets say when auth is missing.
- **Postman import/export:** export any collection as Postman Collection v2.1 JSON, and import v2.0/v2.1 collections (folders, params, headers, auth and bodies), with warnings for anything unsupported.
- **Import:** one Import dialog takes a file (drop or choose) or pasted text, detects the format, and previews what it found before adding anything: Postman collections and environments, OpenAPI 3.0/3.1 and Swagger 2.0 (JSON or YAML), Insomnia exports (v4 JSON and v5 YAML, with environments), HAR files saved from browser dev tools (a folder per host), Echoyard backups, and cURL commands (bash or Windows cmd, as browsers' "Copy as cURL" produce), which open as a new request. Files over 10 MB are refused.
- **OpenAPI:** an imported spec becomes a collection with a folder per tag and a request per operation, with parameters, example bodies (from examples or generated from schemas) and auth. Its server goes into a new environment as `baseUrl`, and path parameters and credentials become `{{variables}}`. Only local `$ref`s are followed. Any collection can also be exported as a basic OpenAPI 3.0 document in YAML or JSON.
- **History as HAR:** the History tab's **Export as HAR** downloads the requests you sent as a HAR 1.2 file, with variables resolved, status and timing. Response headers and bodies aren't included.
- **Environments and cURL out:** export any environment as a Postman environment file, or import one, from the Environments manager; copy any saved request as a cURL command from its menu.
- **Backup and restore:** download everything (collections, environments, global variables, history and mock servers) as one versioned JSON file from the header's ⋯ menu. Restoring adds to what you have and never replaces or removes anything.
- **Layout:** drag the divider to resize the sidebar, or hide it with the header button or Ctrl/⌘+B; on windows narrower than 1024 px it opens as a drawer. On windows 1280 px and wider, the header can put the request and response side by side. Dividers also work from the keyboard (arrow keys, Home, End, Enter to reset), and sizes are remembered.
- **Themes:** Light, Dark, or Auto (follows your OS setting and updates live).
- **Mock servers (API virtualization):** create mock servers in the Mocks tab, each with routes such as `GET /users/:id` or `ANY /files/*`, a status, headers, a body and an optional delay. Bodies and header values can use `{{params.id}}`, `{{query.page}}`, `{{headers.x-key}}`, `{{body.field}}`, `{{$uuid}}`, `{{$timestamp}}`, `{{$isoDate}}` and the other dynamic variables. Pick a mock server for an environment and its requests are answered by the mock instead of the real API, optionally passing unmatched requests through. Click **Mock** on any response to turn it into a route.
- **Cookie jar:** cookies that responses set (including during redirects) are kept per domain and path, following Domain, Path, Expires/Max-Age and Secure, and sent with later requests that match, unless the request has its own `Cookie` header or turns **Send cookies from the cookie jar** off in its Settings tab. The cookie button in the header opens a dialog to view, edit, add and delete them. The jar is kept in `localStorage` across reloads, and isn't included in backups.
- **Proxy and certificates:** the network button in the header sets how the server reaches APIs: an HTTP or HTTPS proxy (with a login and a no-proxy list, or taken from `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`), client certificates per host (PEM certificate and key, or PFX, with a passphrase) and an extra CA file. Paths are read on the server. A request's Settings tab can **skip the certificate check**; it is off by default, applies to that request's own origin only, and the response says so. cURL snippets then include `--insecure`.
- **WebSockets:** pick **WebSocket** as the method, or type a `ws://` or `wss://` URL, then **Connect**. Headers, auth (bearer, basic and API key), cookies, `{{variables}}` and the network settings apply to the handshake. The Message tab sends text or JSON (Ctrl/⌘+Enter), and the log shows what was sent and received with timestamps; click a message to see it formatted. The local server holds the connection, because a browser can't set headers on a WebSocket. Requests save to collections; the collection runner skips them, and they aren't added to History.
- **gRPC:** pick **gRPC** as the method, or type a `grpc://` or `grpcs://` URL (host and port only). **Load methods** asks the server by reflection, or reads the `.proto` file whose path you give; the path is read on the machine running Echoyard. Pick a method and the Message tab starts from a JSON template of its request. **Send** makes a unary call, answered like a response: the status is the gRPC code, the headers are the metadata returned, assertions apply and it goes into History. **Start** opens a server, client or bidirectional stream as a message log, with **Finish sending** to close your side; streams aren't added to History. Metadata, auth (bearer, basic, OAuth 2.0 and API key in a header; a stream needs its OAuth token already), `{{variables}}`, the timeout (unary calls) and the network settings apply; a proxy must be `http://`. Digest and AWS auth, scripts and the cookie jar don't apply. Requests save to collections, but the collection runner and command line skip them, and Postman, OpenAPI and HAR exports leave them out. Insomnia imports bring gRPC requests in.
- **Response examples:** **Save as example** keeps a response (status, headers and body) with its request. Examples are listed under the request in Collections, and **Create mock server** in a collection's or folder's menu makes a route from each one. Postman import and export and workspace files keep them, and OpenAPI import brings in the examples written in the spec. **An example's body is saved as it is**, so check it for tokens or personal data before sharing files.
- **Event streams:** a `text/event-stream` response is shown as it arrives, with each event's time, name, id and data. **Cancel** closes the stream and keeps what came. The runner and command line read until the stream ends or for 30 s (`--stream-limit`), and History keeps the events up to its size limit.
- **Response viewer:** status, time and size; a collapsible, searchable JSON tree; raw and pretty views with Ctrl/⌘+F search; copy to clipboard; response headers and parsed cookies. Images, PDFs, audio and video are previewed, and HTML can be previewed in a sandboxed frame with scripts off. **Save** downloads any response body, named from `Content-Disposition` or the URL. Bodies over 1 MB open in Raw, and big JSON trees start collapsed. The proxy reads at most 20 MB of a body (`ECHOYARD_MAX_RESPONSE_MB` changes it) and says when it cut one.
- **JSONPath filter:** type a path such as `$.items[?(@.active)].id` above a JSON body to see only the matches, with their count and **Copy result**. It covers most of [RFC 9535](https://www.rfc-editor.org/rfc/rfc9535) (wildcards, `..`, slices and filters), plus `=~` for regular expressions and `.length`, and is remembered for each request.
- **Compare responses:** **Compare with…** on a response, or the same button on a History entry, shows two responses side by side: status, headers and body, with differences marked. It starts from the previous response to the same method and URL, and either side can be any response in History. JSON is pretty-printed with keys sorted first, so order and spacing don't count as differences.
- **Timing breakdown:** hover or focus a response's time to see DNS lookup, TCP connect, TLS handshake, waiting (time to first byte) and download. History, HAR exports and the command line's JSON report keep these timings.
- **Documentation:** write Markdown in a request's **Docs** tab, or **Docs…** in a collection's or folder's menu, with a preview. Raw HTML isn't rendered, and images show as links. **Export docs (HTML)** downloads a collection as one page with its folders, requests and docs; it includes URLs and the names of params and headers, but not their values. Workspace files, and Postman and OpenAPI import and export, keep descriptions; Insomnia imports bring them in.
- **Keyboard shortcuts:** Ctrl/⌘+K opens a command palette that finds requests, environments and actions as you type. Ctrl/⌘+Enter sends, Ctrl/⌘+L goes to the URL bar, and Ctrl/⌘+/ lists every shortcut (inside a code editor it toggles a comment instead). Browsers keep Ctrl/⌘+T, Ctrl/⌘+W and tab switching for themselves, so use Alt+T, Alt+W and Alt+PageDown/PageUp there.

## Request scripts

A request's **Scripts** tab has two editors, **Before request** and **After response**, and so does **Scripts** in a collection's or folder's settings. For each phase the collection's script runs first, then each folder's, then the request's.

```js
// Before request
req.setHeader("X-Signature", hash.hmacSha256(vars.get("key"), req.body ?? ""));

// After response
vars.set("token", res.json().token);
test("logged in", () => assert(res.status === 200, "status " + res.status));
```

| Name                   | What it has                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `req`                  | `method`, `url`, `headers`, `body` (raw mode), `getHeader`, `setHeader`, `removeHeader`, `setUrl`, `setMethod`, `setBody` |
| `res` (after response) | `status`, `statusText`, `headers`, `getHeader`, `body`, `json()`, `responseTime`                                          |
| `vars`                 | `get`, `set`, `interpolate("{{name}}")`                                                                                   |
| `env`                  | `name`, `get`, `set` (the active environment)                                                                             |
| `test`, `assert`       | Checks, shown in the response's **Tests** tab; `assert.schema(value, schema)` checks a JSON Schema                        |
| `sendRequest`          | Sends another request; `await` it, or pass a `(error, response)` callback                                                 |
| `console`              | Output, shown in the response's **Console** tab                                                                           |
| `hash`, `btoa`, `atob` | `hash.sha256(data, encoding)` and `hash.hmacSha256(key, data, encoding)`; `encoding` is `hex` (default) or `base64`       |

- `req` is the request before `{{variables}}` are filled in and before auth is added. What a script changes applies to that send only, not to the saved request.
- `vars.set` keeps a value until the page is reloaded (in a run from the command line, until the run ends), and it wins over every other variable.
- `env.set` saves into the active environment. A variable it creates is **secret**, since it is often a token. A run from the command line doesn't write it back to the file.
- If a before-request script fails, nothing is sent. A failing after-response script shows as a failed test.
- Scripts run in [QuickJS](https://bellard.org/quickjs/) compiled to WebAssembly, with no access to the page, cookies, `localStorage` or files. The one way out is `sendRequest`. Each script has 2 seconds of its own running time and 30 seconds in all, waiting for requests included, and may send up to 20 requests.
- `await sendRequest({ method, url, headers, body })`, or `sendRequest(url)`, sends another request and answers with `status`, `headers`, `body` and `json()`. It takes the same path as Send (network settings, cookie jar, mocks) and fills in `{{variables}}`, but doesn't add the request's or folder's auth.
- **Scripts in imported or pulled files run when you send.** Read them first: a script can't read your saved data, but it can read variables, secret ones included, and send them to any server.
- Postman import maps the common `pm.*` calls. A script using anything else is kept, commented out. Scripts don't run for WebSocket connections and aren't part of code snippets.

## Workspace folder

By default, collections and environments live in the browser. Point Echoyard at a folder and they are YAML files there instead, so you can review them in pull requests and share them with git:

```bash
ECHOYARD_WORKSPACE_DIR=../my-api/echoyard npm start
# PowerShell: $env:ECHOYARD_WORKSPACE_DIR = "..\my-api\echoyard"; npm start
```

```
collections/
  Team API/
    opencollection.yml      # the collection's name, auth and variables
    Users/
      folder.yml
      List users.yml        # one request: HTTP, WebSocket or gRPC
environments/
  Local.yml
```

- The files follow [OpenCollection](https://www.opencollection.com/). Echoyard's ids, and the few options OpenCollection has no place for, are in a comment on each file's first line.
- Saving in the app writes the files. Changes made to the files (an editor, a `git pull`) appear in the app within a few seconds. An open request with unsaved edits keeps them.
- If both changed, the files win. What the browser had is kept, and a banner lets you download it and restore it. The same happens the first time a browser with its own data opens a folder that already has some; an empty folder is filled from the browser instead.
- **Secrets are not written.** Values of secret variables, auth passwords, tokens and keys, and headers such as `Authorization`, `Cookie` or `X-API-Key` are written empty, unless they only refer to a `{{variable}}`. Each person's browser keeps their own values. **URLs, query params and request bodies are written exactly as typed**, so put a `{{secret variable}}` in them rather than the secret itself.
- Only the body mode in use is saved. File attachments are saved by name, not contents.
- A file Echoyard can't read is reported and left alone, as are other files and symbolic links. Before-request and after-response [scripts](#request-scripts) are saved. Keys Echoyard doesn't use (`tags`, test scripts) are kept, but comments are lost from a file it has to rewrite.
- History, cookies, global variables and mock servers stay where they were.

## Command line

Run a collection's requests and assertions without the browser, for example in CI:

```bash
npx echoyard run ../my-api/echoyard --env Local --var token="$API_TOKEN"
```

(In a checkout, `npm run echoyard -- run ...` does the same.) The collection is a workspace folder, an Echoyard backup, or a Postman, OpenAPI, Insomnia or HAR file. `--env` takes a Postman or workspace environment file, or the name of an environment in the collection.

| Option                         | What it does                                              |
| ------------------------------ | --------------------------------------------------------- |
| `--var name=value`             | Set a variable, e.g. a secret (repeatable)                |
| `--folder name`                | Run one collection or folder (`Collection/Folder`)        |
| `--data rows.csv`              | One iteration per CSV or JSON row                         |
| `--iterations n`, `--delay ms` | Repeat the run; wait between requests                     |
| `--reporter junit\|json\|html` | A report, on standard output or in the `-o` file          |
| `--bail`                       | Stop at the first failure                                 |
| `--timeout ms`, `--insecure`   | Default timeout; don't check TLS certificates             |
| `--stream-limit ms`            | How long to read an event stream (30000)                  |
| `--no-mock`                    | Send to the real API although the environment uses a mock |

The exit status is 0 when everything passed, 1 when a request couldn't be sent or an assertion failed, and 2 when the run couldn't start. A request with no assertions passes whatever status it gets. Requests are sent as in the app (inherited auth, variables, cookies, network settings from `.echoyard/settings.json`), including [scripts](#request-scripts), except that files can't be attached, WebSocket and gRPC requests are skipped and mock servers aren't run. Secrets aren't in workspace files or backups, so pass them with `--var` and refer to them as `{{token}}`.

In GitHub Actions, with a workspace folder `echoyard/` in your repository:

```yaml
jobs:
  api-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 22
      - run: >
          npx --yes echoyard run echoyard --env CI
          --var token="$API_TOKEN" --reporter junit -o report.xml
        env:
          API_TOKEN: ${{ secrets.API_TOKEN }}
```

## How it works

- **`/api/proxy`** is the way into the server-side execution engine (`src/lib/execute.ts`), which the command line uses too. The browser POSTs a description of the request; the server performs it (so browser CORS rules don't apply) and returns status, headers, parsed cookies, body, response time and size.
- **`/api/grpc`** makes gRPC calls (`src/lib/grpc/`): the server speaks HTTP/2 to the API, which a browser can't do for gRPC.
- **`/api/mock/<server>/...`** serves mock servers to Echoyard and to any other HTTP client (with CORS headers). Mock servers are managed through `/api/mocks` and saved in `.echoyard/mocks.json` (set `ECHOYARD_DATA_DIR` to store them elsewhere).
- **State** lives in a Zustand store (`src/store/useAppStore.ts`) persisted to `localStorage`. With a workspace folder, `src/store/workspaceSync.ts` keeps it and the files in step through `/api/workspace`.
- **UI** is a 3-pane workspace: sidebar, request builder, and response viewer with a draggable split and a dark/light toggle.

### Security

The proxy will call any URL you give it, so Echoyard is built to stay on your own machine:

- `npx echoyard`, `npm run dev` and `npm start` listen on `127.0.0.1` only, so other devices on your network can't reach them.
- `src/proxy.ts` refuses API requests whose `Host` isn't `localhost`, `127.0.0.1` or `[::1]` (this blocks DNS rebinding). `/api/proxy`, `/api/ws`, `/api/grpc`, `/api/mocks`, `/api/settings` and `/api/workspace` also refuse calls from other websites, and require a JSON body to send or save. Mock servers stay callable from any origin.
- Mock responses are sent with `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`, so an HTML mock can't run script with access to Echoyard's saved data.
- Network settings are saved in `.echoyard/settings.json` (or under `ECHOYARD_DATA_DIR`), including the proxy password and certificate passphrases **in plain text**. The browser is never sent them back, but anyone who can read that file, or who can reach Echoyard's pages, can use them.
- When a redirect goes to another origin, the proxy drops `Authorization`, `Cookie` and an API key header, like curl.

To serve Echoyard on another host name (for example on your LAN), start it with `--host 0.0.0.0` (`-H 0.0.0.0` for `npm run dev`) and list the names in `ECHOYARD_ALLOWED_HOSTS` (comma-separated). The Docker image listens on all interfaces inside the container, so publish its port on `127.0.0.1` as shown above. Add real auth before deploying it anywhere public.

## Roadmap

- [x] **Step 1:** Project setup, persisted store, `/api/proxy`, 3-pane layout, theme toggle
- [x] **Step 2:** Params (synced with the URL), Auth, Headers, Body editors; environments and `{{variable}}` interpolation; response viewer with JSON tree, search, copy, headers, cookies
- [x] **Step 3:** Collections, history, cURL / fetch / Python snippets, Postman collection import/export
- [x] **Step 4:** API virtualization: mock endpoints served by the app, switchable per environment

## Releasing

Bump `version` in `package.json`, merge, then push a matching tag (`git tag v0.2.0 && git push origin v0.2.0`). The Release workflow publishes the npm package through [trusted publishing](https://docs.npmjs.com/trusted-publishers/) (on npmjs.com, the package's Trusted Publisher is GitHub Actions, `surkuar/Echoyard`, `release.yml`; no token is stored) and pushes the Docker image to `ghcr.io/surkuar/echoyard` for amd64 and arm64. The package holds only the compiled server and CLI, without source maps.

## License

[MIT](LICENSE)
