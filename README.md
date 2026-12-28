<div align="center">

# Echoyard

**A local-first API client for REST, GraphQL, WebSocket and gRPC, with mock servers and a CLI test runner.**

Build requests, organise them in collections, test them with assertions and scripts, and run them in CI. It runs on your machine, so your data stays there.

[![CI](https://github.com/surkuar/Echoyard/actions/workflows/ci.yml/badge.svg)](https://github.com/surkuar/Echoyard/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/echoyard?logo=npm&color=cb3837)](https://www.npmjs.com/package/echoyard)
[![npm downloads](https://img.shields.io/npm/dm/echoyard?logo=npm&color=cb3837)](https://www.npmjs.com/package/echoyard)
[![Docker](https://img.shields.io/badge/docker-ghcr.io%2Fsurkuar%2Fechoyard-2496ed?logo=docker&logoColor=white)](https://github.com/surkuar/Echoyard/pkgs/container/echoyard)
[![Node](https://img.shields.io/node/v/echoyard?logo=node.js&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[Quick start](#quick-start) · [Features](#features) · [Documentation](#documentation) · [Development](docs/development.md)

![The Echoyard workspace](https://raw.githubusercontent.com/surkuar/Echoyard/main/docs/screenshot.png)

</div>

## Quick start

You need [Node.js](https://nodejs.org) 22.19 or later.

```bash
npx echoyard                 # open the app at http://localhost:3000, nothing to install
npm install -g echoyard      # or install it once
echoyard                     # and start it
```

Or run an API description from the command line, without the app. Save this as `api.yml`:

```yaml
openapi: 3.0.0
info: { title: Demo, version: "1" }
servers: [{ url: "https://registry.npmjs.org" }]
paths:
  { /echoyard/latest: { get: { responses: { "200": { description: OK } } } } }
```

```bash
npx echoyard run api.yml
```

| Option          | Default     | What it does                                              |
| --------------- | ----------- | --------------------------------------------------------- |
| `--port <n>`    | `3000`      | Port to listen on                                         |
| `--host <addr>` | `127.0.0.1` | Address to listen on (`0.0.0.0` to accept other machines) |

Mock servers and settings are saved in `.echoyard` in the folder you start it from.

### Docker

```bash
docker run --rm -p 127.0.0.1:3000:3000 -v echoyard-data:/data ghcr.io/surkuar/echoyard
```

Images are published for `amd64` and `arm64`.

<details>
<summary>Notes for running in Docker</summary>

- Mock servers and settings are kept in the `/data` volume.
- `localhost` inside the container is the container itself. To test an API running on your machine, use `http://host.docker.internal:<port>` (on Linux, add `--add-host=host.docker.internal:host-gateway`).
- Echoyard only answers requests addressed to `localhost`. To open it by another name or IP (another machine, a Compose service name), add `-e ECHOYARD_ALLOWED_HOSTS=myhost`.
- Files the server reads (client certificates, CA files, `.proto` files, a [workspace folder](docs/workspace.md)) must be mounted, for example `-v "$PWD/my-api:/workspace" -e ECHOYARD_WORKSPACE_DIR=/workspace`.
- `docker build -t echoyard .` builds the image from a checkout.

</details>

### From source

```bash
git clone https://github.com/surkuar/Echoyard.git
cd Echoyard
npm install
npm run dev
```

See [Development](docs/development.md) for scripts, tests and CI.

## Why Echoyard

- **No account, no cloud.** Collections, environments and history live in your browser, or as YAML files in your repository. Nothing is sent anywhere except the APIs you call.
- **One tool from first request to CI.** Explore an API in the app, add assertions, then run the same collection with `npx echoyard run` in your pipeline.
- **Git-friendly.** A [workspace folder](docs/workspace.md) stores each request as an [OpenCollection](https://www.opencollection.com/) YAML file you can review in pull requests. Secrets are never written to disk.
- **Brings your existing work.** Imports collections and environments from other API clients, OpenAPI specs, HAR files and cURL commands.

## Features

|                     |                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Requests**        | All HTTP methods, tabs, params synced with the URL, headers with autocomplete, JSON/XML/text, form-data, URL-encoded and binary bodies           |
| **Protocols**       | REST, GraphQL (schema-aware editor and docs), WebSocket, gRPC (reflection or `.proto`, unary and streaming), server-sent events                  |
| **Auth**            | Bearer, Basic, Digest, API key, AWS Signature v4 and OAuth 2.0 (with PKCE), inherited from collections and folders                               |
| **Variables**       | Environments, global, collection, folder and request scopes, secret values, dynamic values such as `{{$guid}}`, set from responses               |
| **Testing**         | No-code assertions, JSON Schema checks, JavaScript [scripts](docs/scripting.md) in a sandbox, a collection runner with data files                |
| **Responses**       | JSON tree, JSONPath filter, search, image/PDF/HTML preview, side-by-side compare, timing breakdown, cookie jar                                   |
| **Mock servers**    | Route-based mocks with templated responses, switchable per environment, created from any response or saved example                               |
| **Import / export** | Collections and environments from other API clients, OpenAPI 3 and 2, HAR and cURL in; collections, OpenAPI, HAR, HTML docs and full backups out |
| **Code generation** | cURL, fetch, axios, Python, Go, Java, C#, PHP, Ruby, Swift, Kotlin, Rust, HTTPie, wget, PowerShell and more                                      |
| **Command line**    | [`echoyard run`](docs/cli.md) with JUnit, JSON and HTML reports for CI                                                                           |
| **Network**         | HTTP(S) proxies, client certificates, custom CA files                                                                                            |
| **Interface**       | Light, dark and auto themes, command palette (Ctrl/⌘+K), keyboard shortcuts, resizable side-by-side layout                                       |

Every feature is described in detail in [docs/features.md](docs/features.md).

## Run collections in CI

```bash
npx echoyard run ./echoyard --env CI --var token="$API_TOKEN" --reporter junit -o report.xml
```

The exit status is `0` when every assertion passes and `1` when any fails, so it drops into any pipeline. See [Command line](docs/cli.md) for all options and a GitHub Actions example.

## Documentation

| Guide                                 | What it covers                                                   |
| ------------------------------------- | ---------------------------------------------------------------- |
| [Features](docs/features.md)          | A complete tour of the app                                       |
| [Request scripts](docs/scripting.md)  | The `req`, `res`, `vars`, `test` and `sendRequest` scripting API |
| [Workspace folder](docs/workspace.md) | Storing collections as YAML files in git                         |
| [Command line](docs/cli.md)           | `echoyard run` options, reports and CI setup                     |
| [Architecture](docs/architecture.md)  | How the proxy, execution engine, mocks and state fit together    |
| [Security model](docs/security.md)    | What Echoyard protects against, and what it stores in plain text |
| [Development](docs/development.md)    | Running from source, scripts, CI and releasing                   |

## Built with

[Next.js 16](https://nextjs.org) · [React 19](https://react.dev) · [TypeScript](https://www.typescriptlang.org) · [Tailwind CSS 4](https://tailwindcss.com) · [Zustand](https://zustand.docs.pmnd.rs) · [CodeMirror 6](https://codemirror.net) · [Lucide](https://lucide.dev) · [QuickJS](https://bellard.org/quickjs/)

## Security

Echoyard's proxy will call any URL you give it, so it is built to stay on your own machine: it listens on `127.0.0.1`, refuses requests addressed to other host names and refuses calls from other websites. Add real authentication before exposing it anywhere. Read the [security model](docs/security.md) for details.

## Contributing

Issues and pull requests are welcome. Before opening a pull request, run `npm run lint`, `npm run typecheck` and `npm test`; CI also runs Prettier, the end-to-end tests and CodeQL. See [Development](docs/development.md).

## License

[MIT](LICENSE) © surkuar
