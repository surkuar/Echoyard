# Request scripts

Run JavaScript before a request is sent and after its response arrives.

A request's **Scripts** tab has two editors, **Before request** and **After response**, and so does **Scripts** in a collection's or folder's settings. For each phase the collection's script runs first, then each folder's, then the request's.

```js
// Before request
req.setHeader("X-Signature", hash.hmacSha256(vars.get("key"), req.body ?? ""));

// After response
vars.set("token", res.json().token);
test("logged in", () => assert(res.status === 200, "status " + res.status));
```

| Name                   | What it has                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `req`                  | `method`, `url`, `headers`, `body` (raw mode), `getHeader`, `setHeader`, `removeHeader`, `setUrl`, `setMethod`, `setBody` |
| `res` (after response) | `status`, `statusText`, `headers`, `getHeader`, `body`, `json()`, `responseTime`                                          |
| `vars`                 | `get`, `set`, `interpolate("{{name}}")`                                                                                   |
| `env`                  | `name`, `get`, `set` (the active environment)                                                                             |
| `test`, `assert`       | Checks, shown in the response's **Tests** tab; `assert.schema(value, schema)` checks a JSON Schema                        |
| `sendRequest`          | Sends another request; `await` it, or pass a `(error, response)` callback                                                 |
| `console`              | Output, shown in the response's **Console** tab                                                                           |
| `hash`, `btoa`, `atob` | `hash.sha256(data, encoding)` and `hash.hmacSha256(key, data, encoding)`; `encoding` is `hex` (default) or `base64`       |

- `req` is the request before `{{variables}}` are filled in and before auth is added. What a script changes applies to that send only, not to the saved request.
- `vars.set` keeps a value until the page is reloaded (in a run from the command line, until the run ends), and it wins over every other variable.
- `env.set` saves into the active environment. A variable it creates is **secret**, since it is often a token. A run from the command line doesn't write it back to the file.
- If a before-request script fails, nothing is sent. A failing after-response script shows as a failed test.
- Scripts run in [QuickJS](https://bellard.org/quickjs/) compiled to WebAssembly, with no access to the page, cookies, `localStorage` or files. The one way out is `sendRequest`. Each script has 2 seconds of its own running time and 30 seconds in all, waiting for requests included, and may send up to 20 requests.
- `await sendRequest({ method, url, headers, body })`, or `sendRequest(url)`, sends another request and answers with `status`, `headers`, `body` and `json()`. It takes the same path as Send (network settings, cookie jar, mocks) and fills in `{{variables}}`, but doesn't add the request's or folder's auth.
- **Scripts in imported or pulled files run when you send.** Read them first: a script can't read your saved data, but it can read variables, secret ones included, and send them to any server.
- Postman import maps the common `pm.*` calls. A script using anything else is kept, commented out. Scripts don't run for WebSocket connections and aren't part of code snippets.
