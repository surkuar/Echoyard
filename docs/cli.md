# Command line

Run a collection's requests and assertions without the browser, for example in CI.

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

The exit status is 0 when everything passed, 1 when a request couldn't be sent or an assertion failed, and 2 when the run couldn't start. A request with no assertions passes whatever status it gets. Requests are sent as in the app (inherited auth, variables, cookies, network settings from `.echoyard/settings.json`), including [scripts](scripting.md), except that files can't be attached, WebSocket and gRPC requests are skipped and mock servers aren't run. Secrets aren't in workspace files or backups, so pass them with `--var` and refer to them as `{{token}}`.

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
