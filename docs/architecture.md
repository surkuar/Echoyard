# Architecture

How the pieces of Echoyard fit together.

- **`/api/proxy`** is the way into the server-side execution engine (`src/lib/execute.ts`), which the command line uses too. The browser POSTs a description of the request; the server performs it (so browser CORS rules don't apply) and returns status, headers, parsed cookies, body, response time and size.
- **`/api/grpc`** makes gRPC calls (`src/lib/grpc/`): the server speaks HTTP/2 to the API, which a browser can't do for gRPC.
- **`/api/mock/<server>/...`** serves mock servers to Echoyard and to any other HTTP client (with CORS headers). Mock servers are managed through `/api/mocks` and saved in `.echoyard/mocks.json` (set `ECHOYARD_DATA_DIR` to store them elsewhere).
- **State** lives in a Zustand store (`src/store/useAppStore.ts`) persisted to `localStorage`. With a workspace folder, `src/store/workspaceSync.ts` keeps it and the files in step through `/api/workspace`.
- **`/api/git`** runs the user's `git` in the workspace folder (`src/lib/git/`) for the Git panel.
- **UI** is a 3-pane workspace: sidebar, request builder, and response viewer with a draggable split and a dark/light toggle.
