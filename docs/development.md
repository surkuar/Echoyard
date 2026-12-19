# Development

Working on Echoyard itself.

## Run from source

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

## Continuous integration

Every push and pull request runs these GitHub Actions checks:

- **Format, lint and type-check:** Prettier, ESLint, TypeScript
- **Unit tests:** Vitest with coverage (report uploaded as an artifact)
- **Build and end-to-end tests:** production build, then Playwright against a local echo server
- **Dependency audit:** `npm audit` on production dependencies
- **npm package and Docker image:** packs the package, checks it holds no source, installs it and starts it; builds and starts the image
- **CodeQL:** security analysis on `main`, pull requests and weekly

Dependabot opens weekly update PRs for npm packages and GitHub Actions.

## Releasing

Bump `version` in `package.json`, merge, then push a matching tag (`git tag v0.2.0 && git push origin v0.2.0`). The Release workflow publishes the npm package through [trusted publishing](https://docs.npmjs.com/trusted-publishers/) (on npmjs.com, the package's Trusted Publisher is GitHub Actions, `surkuar/Echoyard`, `release.yml`; no token is stored) and pushes the Docker image to `ghcr.io/surkuar/echoyard` for amd64 and arm64. The package holds only the compiled server and CLI, without source maps.
