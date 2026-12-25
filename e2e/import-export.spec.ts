import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";
import { clickSend } from "./send";

const ECHO = `http://localhost:${ECHO_PORT}`;

const tree = (page: Page) => page.getByRole("tree", { name: "Collections" });
const item = (page: Page, name: string) =>
  tree(page).getByRole("treeitem", { name, exact: true });

async function openImport(page: Page) {
  await page.getByRole("button", { name: "Import", exact: true }).click();
  return page.getByRole("dialog", { name: "Import" });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

test("detects the format of an imported file and previews it", async ({
  page,
}) => {
  const dialog = await openImport(page);

  // A Postman environment, dropped in as a file.
  await dialog.getByLabel("File to import").setInputFiles({
    name: "Staging.postman_environment.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        name: "QA",
        values: [{ key: "baseUrl", value: ECHO, enabled: true }],
        _postman_variable_scope: "environment",
      }),
    ),
  });
  await expect(dialog.getByLabel("Import preview")).toHaveText(
    'Postman environment "QA": found 1 variable.',
  );

  // Formats that aren't supported yet say so.
  await dialog.getByLabel("File to import").setInputFiles({
    name: "old.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"_type":"export","__export_format":3}'),
  });
  await expect(dialog.getByLabel("Import preview")).toContainText(
    "Insomnia export format 3 isn't supported",
  );

  // A Postman collection with variables.
  await dialog.getByLabel("File to import").setInputFiles({
    name: "demo.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        info: {
          name: "Detected",
          schema:
            "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        },
        item: [
          {
            name: "Users",
            item: [{ name: "List users", request: "{{host}}/users" }],
          },
          { name: "Health", request: `${ECHO}/health` },
        ],
        variable: [{ key: "host", value: ECHO }],
      }),
    ),
  });
  await expect(dialog.getByLabel("Import preview")).toHaveText(
    'Postman collection "Detected": found 2 requests in 2 folders, 1 collection variable.',
  );
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText(
    'Imported "Detected" with 2 requests.',
  );
  await expect(dialog.getByRole("status")).toContainText(
    "It has 1 collection variable",
  );
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    item(page, "Detected").getByRole("treeitem", { name: "List users" }),
  ).toBeVisible();
  // The variable stayed on the collection, and resolves from there.
  await item(page, "Detected")
    .getByRole("treeitem", { name: "List users" })
    .click();
  const sent = page.waitForRequest("**/api/proxy");
  await clickSend(page);
  expect((await sent).postDataJSON().url).toBe(`${ECHO}/users`);
});

test("pasting a cURL command opens it as a request", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const dialog = await openImport(page);
  await dialog.getByRole("tab", { name: "Paste text or cURL" }).click();
  await dialog
    .getByLabel("Text to import")
    .fill(
      `curl '${ECHO}/orders?limit=5' \\\n  -H 'X-Trace: abc' \\\n  -u ada:secret \\\n  --data-raw '{"item":"tea"}' \\\n  --compressed`,
    );
  await expect(dialog.getByLabel("Import preview")).toHaveText(
    `cURL command: found a POST request to ${ECHO}/orders?limit=5.`,
  );
  await dialog.getByRole("button", { name: "Open request" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByLabel("HTTP method")).toHaveValue("POST");
  await expect(page.getByLabel("Request URL")).toHaveValue(
    `${ECHO}/orders?limit=5`,
  );
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Response status")).toContainText("200");
  await page.getByRole("button", { name: "Raw" }).click();
  const echoed = JSON.parse(
    await page.getByRole("textbox", { name: "Response body" }).innerText(),
  );
  expect(echoed.method).toBe("POST");
  expect(echoed.query).toEqual({ limit: "5" });
  expect(echoed.headers["x-trace"]).toBe("abc");
  expect(echoed.headers.authorization).toBe("Basic YWRhOnNlY3JldA==");
  expect(echoed.body).toBe('{"item":"tea"}');

  // Save it, then copy it back out as cURL from the collection menu.
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const save = page.getByRole("dialog", { name: "Save request" });
  await save.getByLabel("Request name").fill("Order tea");
  await save.getByLabel("Collection name").fill("Shop");
  await save.getByRole("button", { name: "Save", exact: true }).click();
  await item(page, "Order tea").hover();
  await page.getByRole("button", { name: "Actions for Order tea" }).click();
  await page.getByRole("menuitem", { name: "Copy as cURL" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^curl /);
  expect(copied).toContain("-X POST");
  expect(copied).toContain(`'${ECHO}/orders?limit=5'`);
  expect(copied).toContain("-H 'X-Trace: abc'");
  expect(copied).toContain(`--data-raw '{"item":"tea"}'`);

  // Text that isn't a cURL command or a known format is refused.
  const again = await openImport(page);
  await again.getByRole("tab", { name: "Paste text or cURL" }).click();
  await again.getByLabel("Text to import").fill("wget https://example.com");
  await expect(again.getByLabel("Import preview")).toContainText(
    "doesn't recognise this",
  );
});

test("environments export to and import from Postman files", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Manage environments" }).click();
  const dialog = page.getByRole("dialog", { name: "Manage environments" });
  await dialog
    .getByRole("button", { name: "Development", exact: true })
    .click();

  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export Development" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(
    "Development.postman_environment.json",
  );
  const exported = JSON.parse(readFileSync(await download.path(), "utf8"));
  expect(exported._postman_variable_scope).toBe("environment");
  expect(exported.values).toContainEqual({
    key: "baseUrl",
    value: "http://localhost:4000",
    type: "default",
    enabled: true,
  });

  // Importing it back adds a copy with a unique name.
  await dialog.getByLabel("Import environment file").setInputFiles({
    name: "Development.postman_environment.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  await expect(dialog.getByRole("status")).toContainText(
    'Imported "Development (2)" with 2 variables.',
  );
  await expect(dialog.getByLabel("Environment name")).toHaveValue(
    "Development (2)",
  );

  await dialog.getByLabel("Import environment file").setInputFiles({
    name: "nope.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"info":{},"item":[]}'),
  });
  await expect(dialog.getByRole("status")).toContainText(
    "isn't a Postman environment",
  );
});

test("backs up all data and restores it without replacing anything", async ({
  page,
}) => {
  // Something to back up.
  await page.getByLabel("Request URL").fill(`${ECHO}/backed-up`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Response status")).toContainText("200");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const save = page.getByRole("dialog", { name: "Save request" });
  await save.getByLabel("Request name").fill("Backed up");
  await save.getByLabel("Collection name").fill("Keep me");
  await save.getByRole("button", { name: "Save", exact: true }).click();

  await page.getByRole("button", { name: "Backup and restore" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Back up all data" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^echoyard-backup-\d{4}-\d{2}-\d{2}\.json$/,
  );
  const backup = readFileSync(await download.path(), "utf8");
  const parsed = JSON.parse(backup);
  expect(parsed).toMatchObject({ app: "echoyard", kind: "backup", version: 1 });
  expect(parsed.data.collections[0].name).toBe("Keep me");
  expect(parsed.data.history).toHaveLength(1);
  expect(parsed.data.environments).toHaveLength(3);

  // Restore into a fresh browser profile. Clear storage as the page goes
  // away, after the app has saved its pending changes, or they come back.
  await page.evaluate(() => {
    const clear = () => localStorage.clear();
    window.addEventListener("pagehide", clear);
    document.addEventListener("visibilitychange", clear);
  });
  await page.reload();
  await expect(page.getByText("No collections yet")).toBeVisible();

  await page.getByRole("button", { name: "Backup and restore" }).click();
  await page.getByRole("menuitem", { name: "Restore from backup" }).click();
  const dialog = page.getByRole("dialog", { name: "Restore from backup" });
  await dialog.getByLabel("File to import").setInputFiles({
    name: download.suggestedFilename(),
    mimeType: "application/json",
    buffer: Buffer.from(backup),
  });
  await expect(dialog.getByLabel("Import preview")).toContainText(
    "found 1 request in 1 folder, 3 environments, 1 history entry",
  );
  await dialog.getByRole("button", { name: "Restore" }).click();
  await expect(dialog.getByRole("status")).toContainText(
    "Restored 1 collection, 3 environments, 1 history entry",
  );
  await dialog.getByRole("button", { name: "Done" }).click();

  await item(page, "Backed up").click();
  await expect(page.getByLabel("Request URL")).toHaveValue(`${ECHO}/backed-up`);
  // The fresh profile's own environments were kept; restored ones were added.
  const options = page.getByLabel("Active environment").locator("option");
  await expect(options).toContainText(["Development", "Development (2)"]);
  await page.getByRole("tab", { name: "History" }).click();
  await expect(
    page
      .getByLabel("History")
      .getByRole("button", { name: new RegExp(`${ECHO}/backed-up`) }),
  ).toBeVisible();
});

test("imports an OpenAPI YAML file and exports a collection as OpenAPI", async ({
  page,
}) => {
  const dialog = await openImport(page);
  await dialog.getByLabel("File to import").setInputFiles({
    name: "echo.yaml",
    mimeType: "application/yaml",
    buffer: Buffer.from(
      [
        "openapi: 3.0.3",
        "info:",
        "  title: Echo API",
        "  version: '1'",
        "servers:",
        `  - url: ${ECHO}`,
        "paths:",
        "  /users/{id}:",
        "    get:",
        "      summary: Get user",
        "      tags: [users]",
        "      parameters:",
        "        - name: id",
        "          in: path",
        "          required: true",
        "          schema: { type: string, example: '7' }",
        "        - name: verbose",
        "          in: query",
        "          required: true",
        "          schema: { type: boolean }",
        "  /users:",
        "    post:",
        "      summary: Create user",
        "      tags: [users]",
        "      requestBody:",
        "        content:",
        "          application/json:",
        "            example: { name: Ada }",
        "  /health:",
        "    get:",
        "      operationId: health",
      ].join("\n"),
    ),
  });
  await expect(dialog.getByLabel("Import preview")).toHaveText(
    'OpenAPI 3.0.3 "Echo API": found 3 requests in 2 folders, 1 environment.',
  );
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText(
    'added as the environment "Echo API", now active',
  );
  await dialog.getByRole("button", { name: "Done" }).click();

  // The request works against the server from the spec.
  const api = item(page, "Echo API");
  await api.getByRole("treeitem", { name: "Get user" }).click();
  await expect(page.getByLabel("Request URL")).toHaveValue(
    "{{baseUrl}}/users/{{id}}?verbose=true",
  );
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Response status")).toContainText("200");
  await page.getByRole("button", { name: "Raw" }).click();
  const echoed = JSON.parse(
    await page.getByRole("textbox", { name: "Response body" }).innerText(),
  );
  expect(echoed.path).toBe("/users/7");
  expect(echoed.query).toEqual({ verbose: "true" });

  // Export it back out, as YAML and as JSON.
  await api.locator("> div").hover();
  await page.getByRole("button", { name: "Actions for Echo API" }).click();
  let downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("menuitem", { name: "Export as OpenAPI 3.0 (YAML)" })
    .click();
  let download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("Echo_API.openapi.yaml");
  const yaml = readFileSync(await download.path(), "utf8");
  expect(yaml).toContain("openapi: 3.0.3");
  expect(yaml).toContain("/users/{id}:");
  expect(yaml).toContain(`default: ${ECHO}`);

  await api.locator("> div").hover();
  await page.getByRole("button", { name: "Actions for Echo API" }).click();
  downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("menuitem", { name: "Export as OpenAPI 3.0 (JSON)" })
    .click();
  download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("Echo_API.openapi.json");
  const json = JSON.parse(readFileSync(await download.path(), "utf8"));
  expect(json.paths["/users"].post).toMatchObject({
    summary: "Create user",
    tags: ["users"],
    requestBody: {
      content: { "application/json": { example: { name: "Ada" } } },
    },
  });
  expect(json.paths["/users/{id}"].get.parameters[0]).toMatchObject({
    name: "id",
    in: "path",
    example: "7",
  });

  // Other YAML is refused with a clear message.
  const again = await openImport(page);
  await again.getByLabel("File to import").setInputFiles({
    name: "compose.yaml",
    mimeType: "application/yaml",
    buffer: Buffer.from("services:\n  web:\n    image: nginx\n"),
  });
  await expect(again.getByLabel("Import preview")).toContainText(
    "This YAML isn't an OpenAPI, Swagger or Insomnia document",
  );
});

test("imports a HAR file from browser dev tools", async ({ page }) => {
  const dialog = await openImport(page);
  await dialog.getByLabel("File to import").setInputFiles({
    name: "session.har",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        log: {
          version: "1.2",
          creator: { name: "WebInspector", version: "537.36" },
          entries: [
            {
              request: {
                method: "POST",
                url: `${ECHO}/orders?expand=items`,
                headers: [
                  { name: ":authority", value: `localhost:${ECHO_PORT}` },
                  { name: "content-length", value: "14" },
                  { name: "x-trace", value: "har" },
                  { name: "content-type", value: "application/json" },
                ],
                cookies: [{ name: "sid", value: "abc" }],
                postData: {
                  mimeType: "application/json",
                  text: '{"item":"tea"}',
                },
              },
              response: { status: 201 },
            },
            {
              request: {
                method: "GET",
                url: "data:image/png;base64,AAAA",
                headers: [],
              },
              response: { status: 200 },
            },
          ],
        },
      }),
    ),
  });
  const preview = dialog.getByLabel("Import preview");
  await expect(preview).toContainText(
    'HAR file "session": found 1 request to 1 host.',
  );
  await expect(preview).toContainText(
    "1 request(s) with data:, blob: or other non-HTTP URLs were skipped.",
  );
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText(
    'Imported "session" with 1 request, a folder per host.',
  );
  await dialog.getByRole("button", { name: "Done" }).click();

  await item(page, "session")
    .getByRole("treeitem", { name: `localhost:${ECHO_PORT}` })
    .getByRole("treeitem", { name: "POST /orders" })
    .click();
  await expect(page.getByLabel("Request URL")).toHaveValue(
    `${ECHO}/orders?expand=items`,
  );
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Response status")).toContainText("200");
  await page.getByRole("button", { name: "Raw" }).click();
  const echoed = JSON.parse(
    await page.getByRole("textbox", { name: "Response body" }).innerText(),
  );
  expect(echoed.headers["x-trace"]).toBe("har");
  expect(echoed.headers.cookie).toBe("sid=abc");
  expect(echoed.body).toBe('{"item":"tea"}');
});

test("exports history as a HAR file", async ({ page }) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/first?n=1`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Response status")).toContainText("200");
  await page.getByLabel("HTTP method").selectOption("DELETE");
  await page.getByLabel("Request URL").fill(`${ECHO}/second?status=404`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Response status")).toContainText("404");

  await page.getByRole("tab", { name: "History" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export as HAR" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(
    /^echoyard-history-\d{4}-\d{2}-\d{2}\.har$/,
  );
  const har = JSON.parse(readFileSync(await download.path(), "utf8"));
  expect(har.log.version).toBe("1.2");
  expect(har.log.creator.name).toBe("Echoyard");
  expect(har.log.comment).toContain("only their status and timing");
  expect(har.log.entries).toHaveLength(2);
  expect(har.log.entries[0]).toMatchObject({
    request: {
      method: "GET",
      url: `${ECHO}/first?n=1`,
      queryString: [{ name: "n", value: "1" }],
    },
    response: { status: 200 },
  });
  expect(har.log.entries[1]).toMatchObject({
    request: { method: "DELETE", url: `${ECHO}/second?status=404` },
    response: { status: 404 },
  });
  expect(har.log.entries[1].time).toBeGreaterThanOrEqual(0);
});

test("imports a spec from a URL and syncs what changed in it", async ({
  page,
}) => {
  const operation = (summary: string, ...params: string[]) => ({
    get: {
      summary,
      parameters: params.map((name) => ({
        name,
        in: "query",
        required: true,
        schema: { type: "string", example: "1" },
      })),
    },
  });
  let paths: object = {
    "/users": operation("List users", "page"),
    "/old": operation("Old one"),
  };
  const server = http.createServer((_, res) => {
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        openapi: "3.0.3",
        info: { title: "Synced API", version: "1" },
        servers: [{ url: ECHO }],
        paths,
      }),
    );
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/openapi.json`;
  try {
    const dialog = await openImport(page);
    await dialog.getByRole("tab", { name: "URL", exact: true }).click();
    await dialog.getByLabel("URL to import").fill(url);
    await dialog.getByRole("button", { name: "Fetch" }).click();
    await expect(dialog.getByLabel("Import preview")).toContainText(
      "found 2 requests",
    );
    await dialog.getByRole("button", { name: "Import", exact: true }).click();
    await dialog.getByRole("button", { name: "Done" }).click();

    // An edit of the user's own, saved.
    await item(page, "List users").click();
    const address = page.getByLabel("Request URL");
    await address.fill("{{baseUrl}}/users?page=5");
    await page.getByRole("button", { name: "Save", exact: true }).click();

    paths = {
      "/users": operation("List users", "page", "size"),
      "/orders": operation("List orders"),
    };
    const api = item(page, "Synced API");
    const openSync = async () => {
      await api.locator("> div").hover();
      await page
        .getByRole("button", { name: "Actions for Synced API" })
        .click();
      await page.getByRole("menuitem", { name: "Sync with spec…" }).click();
      return page.getByRole("dialog", {
        name: "Sync Synced API with its spec",
      });
    };
    const sync = await openSync();
    const changes = sync.getByLabel("Spec changes");
    await expect(changes.getByLabel("List orders")).toBeChecked();
    await expect(changes.getByLabel("List users")).toBeChecked();
    await expect(changes).toContainText("Add query param size");
    await expect(changes.getByLabel("Old one")).not.toBeChecked();
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await changes.getByLabel("Old one").check();
    await sync.getByRole("button", { name: "Update collection" }).click();
    await expect(sync.getByRole("status")).toContainText(
      "Added 1 request, updated 1 and removed 1.",
    );
    await sync.getByRole("button", { name: "Done" }).click();

    await expect(address).toHaveValue("{{baseUrl}}/users?page=5&size=1");
    await expect(item(page, "List orders")).toBeVisible();
    await expect(item(page, "Old one")).toHaveCount(0);

    await expect((await openSync()).getByLabel("Spec changes")).toHaveText(
      "The collection matches the spec.",
    );
  } finally {
    server.close();
  }
});
