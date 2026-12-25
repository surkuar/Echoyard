# Workspace folder

Keep collections and environments as YAML files in your repository instead of the browser.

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
- A file Echoyard can't read is reported and left alone, as are other files and symbolic links. Before-request and after-response [scripts](scripting.md) are saved. Keys Echoyard doesn't use (`tags`, test scripts) are kept, but comments are lost from a file it has to rewrite.
- In a Git repository, the sidebar has a [Git panel](#git-panel).
- History, cookies, global variables and mock servers stay where they were.

## Git panel

When the workspace folder is in a Git repository and `git` is installed, the sidebar has a **Git** tab with the current branch and every request, folder and environment that differs from the last commit. Click one to compare its file with the committed one.

- **Commit** takes the ticked changes. Only files in `collections/` and `environments/` are listed and committed; the rest of the repository, and anything you staged there, is left alone.
- **Pull** and **Push** run your own `git` with your settings and credentials, so your hooks run too. Pushing a branch without an upstream publishes it to `origin` (or the only remote) and sets one. The arrows by the branch count commits to push and pull as of the last fetch.
- What Git answers is shown as it is. It can't ask for a password or passphrase, so use a credential helper or `ssh-agent`.
- Conflicts are listed, but resolved in your editor. Switching branches is also done outside the app; the files are loaded again either way.

The Docker image doesn't include `git`, so the tab doesn't show there.
