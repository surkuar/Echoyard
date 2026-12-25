# Security model

The proxy will call any URL you give it, so Echoyard is built to stay on your own machine.

- `npx echoyard`, `npm run dev` and `npm start` listen on `127.0.0.1` only, so other devices on your network can't reach them.
- `src/proxy.ts` refuses API requests whose `Host` isn't `localhost`, `127.0.0.1` or `[::1]` (this blocks DNS rebinding). `/api/proxy`, `/api/ws`, `/api/grpc`, `/api/mocks`, `/api/settings`, `/api/workspace` and `/api/git` also refuse calls from other websites, and require a JSON body to send or save. Mock servers stay callable from any origin.
- Mock responses are sent with `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`, so an HTML mock can't run script with access to Echoyard's saved data.
- Network settings are saved in `.echoyard/settings.json` (or under `ECHOYARD_DATA_DIR`), including the proxy password and certificate passphrases **in plain text**. The browser is never sent them back, but anyone who can read that file, or who can reach Echoyard's pages, can use them.
- With a [workspace folder](workspace.md#git-panel) in a Git repository, `/api/git` runs your `git` there to commit, pull and push, including the repository's hooks. It never runs a shell, and only lists, shows and commits files in `collections/` and `environments/`. Opening a workspace folder in a Git repository runs `git status` there straight away, and a repository's own Git settings (such as `core.fsmonitor`) can start programs, so open a workspace cloned from someone else only if you trust it.
- When a redirect goes to another origin, the proxy drops `Authorization`, `Cookie` and an API key header, like curl.

To serve Echoyard on another host name (for example on your LAN), start it with `--host 0.0.0.0` (`-H 0.0.0.0` for `npm run dev`) and list the names in `ECHOYARD_ALLOWED_HOSTS` (comma-separated). The Docker image listens on all interfaces inside the container, so publish its port on `127.0.0.1` as shown in the [README](../README.md#docker). Add real auth before deploying it anywhere public.
