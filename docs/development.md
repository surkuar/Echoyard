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

Dependabot opens weekly update PRs for npm packages, GitHub Actions and the Docker base image.

## Releasing

Releases are automated with [Release Please](https://github.com/googleapis/release-please). Give pull requests [Conventional Commit](https://www.conventionalcommits.org/) titles and squash-merge them:

| Title                                  | Effect while the version is 0.x |
| -------------------------------------- | ------------------------------- |
| `fix: …`                               | Patch release (0.1.0 → 0.1.1)   |
| `feat: …`, `feat!: …`                  | Minor release (0.1.0 → 0.2.0)   |
| `docs: …`, `chore: …`, `ci: …`, others | No release on their own         |

After each merge to `main`, the Release workflow opens or updates a pull request that bumps `version` and writes `CHANGELOG.md`. Merging that pull request creates the tag and GitHub release, publishes the npm package through [trusted publishing](https://docs.npmjs.com/trusted-publishers/) (on npmjs.com, the package's Trusted Publisher is GitHub Actions, `surkuar/Echoyard`, `release.yml`; no token is stored) and pushes the Docker image to `ghcr.io/surkuar/echoyard` for amd64 and arm64. The package holds only the compiled server and CLI, without source maps.

This needs **Settings → Actions → General → Allow GitHub Actions to create and approve pull requests** turned on.

GitHub holds CI and CodeQL on the release pull request until someone clicks **Approve workflows to run** on it, again after each update. The required checks only count once they have run that way.

The Compatibility workflow runs every Monday (and on demand): it tests the source on the oldest supported, LTS and newest Node.js, and the published package on Linux, Windows and macOS.
