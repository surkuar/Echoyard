# Echoyard

[![CI](https://github.com/surkuar/API_Tester/actions/workflows/ci.yml/badge.svg)](https://github.com/surkuar/API_Tester/actions/workflows/ci.yml)

**Echoyard** is a web-based API testing client (in the spirit of Postman) built with **Next.js 16, React 19, TypeScript, Tailwind CSS 4, Zustand and Lucide icons**.

![Workspace](docs/screenshot.png)

## Getting started

```bash
npm install
npm run dev
# open http://localhost:3000
```

## Scripts

| Command                           | What it does                                            |
| --------------------------------- | ------------------------------------------------------- |
| `npm run dev`                     | Start the dev server                                    |
| `npm run build` / `npm start`     | Production build and server                             |
| `npm run lint`                    | ESLint (fails on warnings)                              |
| `npm run typecheck`               | Generate Next.js route types, then `tsc --noEmit`       |
| `npm run format` / `format:check` | Prettier (with Tailwind class sorting)                  |
| `npm test` / `test:coverage`      | Vitest unit tests, with coverage thresholds             |
| `npm run test:e2e`                | Playwright end-to-end tests (run `npm run build` first) |

## CI

Every push and pull request runs these GitHub Actions checks:

- **Format, lint and type-check:** Prettier, ESLint, TypeScript
- **Unit tests:** Vitest with coverage (report uploaded as an artifact)
- **Build and end-to-end tests:** production build, then Playwright against a local echo server
- **Dependency audit:** `npm audit` on production dependencies
- **CodeQL:** security analysis on `main`, pull requests and weekly

Dependabot opens weekly update PRs for npm packages and GitHub Actions.

## Features

- **Request builder:** method selector with colour-coded badges, a URL bar that highlights `{{variables}}` (green when defined, red when not; hover to see the value), and Params, Auth, Headers and Body tabs.
- **Params** stay in sync with the URL both ways. Rows can be toggled, edited, deleted and dragged to reorder.
- **Auth:** No Auth, Bearer Token, Basic Auth, or API Key (as a header or query param).
- **Headers** with autocomplete for common names and values.
- **Body:** none, form-data, x-www-form-urlencoded, or raw JSON/XML/Text in a CodeMirror editor with syntax highlighting and a Beautify button (which keeps bare `{{variables}}` intact).
- **Environments:** switch between Development, Staging, Production or your own, and manage their variables. Variables are resolved in the URL, params, headers, auth and body when you send.
- **Collections:** a collapsible tree of collections and folders. Create, rename, duplicate, delete and drag items to reorganise them. Save with the Save button or Ctrl/⌘+S; an "Unsaved changes" marker shows when the open request differs from its saved copy.
- **History:** every sent request with its method, URL, status, time and timestamp, grouped by day. Click one to reopen it.
- **Code snippets:** a Code drawer that generates cURL, JavaScript (fetch) and Python (requests) for the current request, with or without variables resolved.
- **Postman import/export:** export any collection as Postman Collection v2.1 JSON, and import v2.0/v2.1 collections (folders, params, headers, auth and bodies), with warnings for anything unsupported.
- **Themes:** Light, Dark, or Auto (follows your OS setting and updates live).
- **Mock servers (API virtualization):** create mock servers in the Mocks tab, each with routes such as `GET /users/:id` or `ANY /files/*`, a status, headers, a body and an optional delay. Bodies and header values can use `{{params.id}}`, `{{query.page}}`, `{{headers.x-key}}`, `{{body.field}}`, `{{$uuid}}`, `{{$timestamp}}` and `{{$isoDate}}`. Pick a mock server for an environment and its requests are answered by the mock instead of the real API, optionally passing unmatched requests through. Click **Mock** on any response to turn it into a route.
- **Response viewer:** status, time and size; a collapsible, searchable JSON tree; raw and pretty views with Ctrl/⌘+F search; copy to clipboard; response headers and parsed cookies.

## How it works

- **`/api/proxy`** (`src/app/api/proxy/route.ts`) is a server-side execution engine. The browser POSTs a description of the request; the server performs it (so browser CORS rules don't apply) and returns status, headers, parsed cookies, body, response time and size.
- **`/api/mock/<server>/...`** serves mock servers to Echoyard and to any other HTTP client (with CORS headers). Mock servers are managed through `/api/mocks` and saved in `.echoyard/mocks.json` (set `ECHOYARD_DATA_DIR` to store them elsewhere).
- **State** lives in a Zustand store (`src/store/useAppStore.ts`) persisted to `localStorage`.
- **UI** is a 3-pane workspace: sidebar, request builder, and response viewer with a draggable split and a dark/light toggle.

> The proxy will call any URL you give it, so keep it on localhost. Add auth or an allowlist before deploying it anywhere public.

## Roadmap

- [x] **Step 1:** Project setup, persisted store, `/api/proxy`, 3-pane layout, theme toggle
- [x] **Step 2:** Params (synced with the URL), Auth, Headers, Body editors; environments and `{{variable}}` interpolation; response viewer with JSON tree, search, copy, headers, cookies
- [x] **Step 3:** Collections, history, cURL / fetch / Python snippets, Postman collection import/export
- [x] **Step 4:** API virtualization: mock endpoints served by the app, switchable per environment
