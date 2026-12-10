# API Tester

[![CI](https://github.com/surkuar/API_Tester/actions/workflows/ci.yml/badge.svg)](https://github.com/surkuar/API_Tester/actions/workflows/ci.yml)

A web-based API testing client (in the spirit of Postman) built with **Next.js 16, React 19, TypeScript, Tailwind CSS 4, Zustand and Lucide icons**.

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
- **Response viewer:** status, time and size; a collapsible, searchable JSON tree; raw and pretty views with Ctrl/⌘+F search; copy to clipboard; response headers and parsed cookies.

## How it works

- **`/api/proxy`** (`src/app/api/proxy/route.ts`) is a server-side execution engine. The browser POSTs a description of the request; the server performs it (so browser CORS rules don't apply) and returns status, headers, parsed cookies, body, response time and size.
- **State** lives in a Zustand store (`src/store/useAppStore.ts`) persisted to `localStorage`.
- **UI** is a 3-pane workspace: sidebar, request builder, and response viewer with a draggable split and a dark/light toggle.

> The proxy will call any URL you give it, so keep it on localhost. Add auth or an allowlist before deploying it anywhere public.

## Roadmap

- [x] **Step 1:** Project setup, persisted store, `/api/proxy`, 3-pane layout, theme toggle
- [x] **Step 2:** Params (synced with the URL), Auth, Headers, Body editors; environments and `{{variable}}` interpolation; response viewer with JSON tree, search, copy, headers, cookies
- [ ] **Step 3:** Collections, history, cURL / fetch / Python snippets, Postman collection import/export
- [ ] **Step 4:** API virtualization: mock endpoints served by the app, switchable per environment
