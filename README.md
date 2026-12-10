# API Tester

[![CI](https://github.com/surkuar/API_Tester/actions/workflows/ci.yml/badge.svg)](https://github.com/surkuar/API_Tester/actions/workflows/ci.yml)

A web-based API testing client (in the spirit of Postman) built with **Next.js 16, React 19, TypeScript, Tailwind CSS 4, Zustand and Lucide icons**.

![Workspace](docs/screenshot-step1.png)

## Getting started

```bash
npm install
npm run dev
# open http://localhost:3000
```

## How it works

- **`/api/proxy`** (`src/app/api/proxy/route.ts`) is a server-side execution engine. The browser POSTs a description of the request; the server performs it (so browser CORS rules don't apply) and returns status, headers, parsed cookies, body, response time and size.
- **State** lives in a Zustand store (`src/store/useAppStore.ts`) persisted to `localStorage`.
- **UI** is a 3-pane workspace: sidebar, request builder, and response viewer with a draggable split and a dark/light toggle.

> The proxy will call any URL you give it, so keep it on localhost. Add auth or an allowlist before deploying it anywhere public.

## Roadmap

- [x] **Step 1:** Project setup, persisted store, `/api/proxy`, 3-pane layout, theme toggle
- [ ] **Step 2:** Params (synced with the URL), Auth, Headers, Body editors; environments and `{{variable}}` interpolation; response viewer with JSON tree, search, copy, headers, cookies
- [ ] **Step 3:** Collections, history, cURL / fetch / Python snippets, Postman collection import/export
- [ ] **Step 4:** API virtualization: mock endpoints served by the app, switchable per environment
