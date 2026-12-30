import { expect, test, type Page } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";
import { clickSend } from "./send";

const ECHO = `http://localhost:${ECHO_PORT}`;

async function send(page: Page) {
  await clickSend(page);
  await expect(page.getByText("200 OK")).toBeVisible();
}

/** The echo server's JSON reply, read from the Raw view. */
async function echoed(page: Page) {
  await page.getByRole("button", { name: "Raw" }).click();
  const text = await page
    .getByRole("textbox", { name: "Response body" })
    .innerText();
  await page.getByRole("button", { name: "Pretty" }).click();
  return JSON.parse(text);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

test("URL and Params tab stay in sync both ways", async ({ page }) => {
  const url = page.getByLabel("Request URL");
  await url.fill(`${ECHO}/search?q=cats&page=2`);

  await expect(page.getByLabel("Query parameters key 1")).toHaveValue("q");
  await expect(page.getByLabel("Query parameters value 2")).toHaveValue("2");

  await page.getByLabel("Query parameters value 1").fill("dogs");
  await page.getByLabel("Query parameters key 3").fill("sort");
  await expect(url).toHaveValue(`${ECHO}/search?q=dogs&page=2&sort`);

  await page.getByLabel("Enable page").uncheck();
  await expect(url).toHaveValue(`${ECHO}/search?q=dogs&sort`);

  await page.getByLabel("Delete sort").click();
  await expect(url).toHaveValue(`${ECHO}/search?q=dogs`);
});

test("environment variables are highlighted and resolved when sending", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Manage environments" }).click();
  const dialog = page.getByRole("dialog", { name: "Manage environments" });
  await dialog
    .getByRole("button", { name: "Development", exact: true })
    .click();
  await dialog.getByLabel("Variables value 1").fill(ECHO);
  await dialog.getByRole("button", { name: "Set active" }).click();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.getByLabel("Active environment")).toHaveText(/Development/);

  await page
    .getByLabel("Request URL")
    .fill("{{baseUrl}}/users/{{token}}?missing={{nope}}");
  await page.getByText("{{baseUrl}}", { exact: true }).hover();
  await expect(page.getByRole("tooltip")).toHaveText(
    `baseUrl = ${ECHO}from environment "Development"`,
  );
  // The URL bar first; the Params table highlights the same variable (#29).
  const nope = page.getByText("{{nope}}", { exact: true });
  await expect(nope).toHaveCount(2);
  await nope.first().hover();
  await expect(page.getByRole("tooltip")).toContainText("not defined");
  await nope.last().hover();
  await expect(page.getByRole("tooltip")).toContainText("not defined");

  await page.getByRole("tab", { name: /Headers/ }).click();
  await page.getByLabel("Headers key 1").fill("X-Token");
  await page.getByLabel("Headers value 1").fill("{{token}}");

  await send(page);
  const body = await echoed(page);
  expect(body.path).toBe("/users/dev-token");
  expect(body.query).toEqual({ missing: "{{nope}}" });
  expect(body.headers["x-token"]).toBe("dev-token");
});

test("auth types add the right headers", async ({ page }) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/auth`);
  await page.getByRole("tab", { name: /Auth/ }).click();

  await page.getByLabel("Auth type").selectOption("basic");
  await page.getByLabel("Username").fill("ada");
  await page.getByLabel("Password").fill("lovelace");
  await send(page);
  expect((await echoed(page)).headers.authorization).toBe(
    `Basic ${Buffer.from("ada:lovelace").toString("base64")}`,
  );

  await page.getByLabel("Auth type").selectOption("apikey");
  await page.getByLabel("API key value").fill("k-123");
  await page.getByLabel("Add API key to").selectOption("query");
  await send(page);
  expect((await echoed(page)).query).toEqual({ "X-API-Key": "k-123" });
});

test("raw JSON body can be beautified and is sent with a content type", async ({
  page,
}) => {
  await page.getByLabel("HTTP method").selectOption("POST");
  await page.getByLabel("Request URL").fill(`${ECHO}/items`);
  await page.getByRole("tab", { name: /Body/ }).click();
  await page.getByLabel("raw").check();

  const editor = page.getByRole("textbox", { name: "Raw body" });
  await editor.click();
  await page.keyboard.type('{"name":"widget","tags":["a"]}');
  await page.getByRole("button", { name: "Beautify JSON" }).click();
  await expect(editor).toContainText('"name": "widget",');

  await send(page);
  const body = await echoed(page);
  expect(JSON.parse(body.body)).toEqual({ name: "widget", tags: ["a"] });
  expect(body.headers["content-type"]).toBe("application/json");
});

test("form bodies are encoded", async ({ page }) => {
  await page.getByLabel("HTTP method").selectOption("POST");
  await page.getByLabel("Request URL").fill(`${ECHO}/form`);
  await page.getByRole("tab", { name: /Body/ }).click();
  await page.getByLabel("x-www-form-urlencoded").check();
  await page.getByLabel("URL-encoded form key 1").fill("city");
  await page.getByLabel("URL-encoded form value 1").fill("New York");
  await send(page);
  expect((await echoed(page)).body).toBe("city=New+York");
});

test("JSON response tree can be searched, collapsed and copied", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByLabel("Request URL").fill(`${ECHO}/tree?needle=haystack`);
  await send(page);

  const tree = page.getByRole("tree", { name: "JSON response" });
  await expect(tree).toContainText('"needle"');

  await page.getByRole("button", { name: "Collapse all" }).click();
  await expect(tree).not.toContainText('"needle"');
  await expect(
    page.getByRole("button", { name: "Expand query" }),
  ).toBeVisible();

  // Searching opens the branches that contain matches.
  await page.getByLabel("Search response").fill("haystack");
  await expect(page.getByText("1 match")).toBeVisible();
  await expect(tree.locator("mark")).toHaveText("haystack");

  await page.getByLabel("Search response").fill("");
  await page.getByRole("button", { name: "Expand all" }).click();
  await expect(tree).toContainText('"needle"');

  await page.getByRole("button", { name: "Copy response body" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(JSON.parse(copied).query).toEqual({ needle: "haystack" });
});

test("typing {{ offers variable names, and dynamic ones get a fresh value (#29, #30)", async ({
  page,
}) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/ids`);
  await page.getByRole("tab", { name: /Headers/ }).click();
  await page.getByLabel("Headers key 1").fill("X-Id");
  const value = page.getByLabel("Headers value 1");
  await value.click();
  await value.pressSequentially("{{$gu");
  const menu = page.getByRole("listbox", { name: "Variables" });
  await expect(menu.getByRole("option")).toHaveText([/\$guid/]);
  await page.keyboard.press("Enter");
  await expect(value).toHaveValue("{{$guid}}");

  await send(page);
  const body = await echoed(page);
  expect(body.headers["x-id"]).toMatch(/^[0-9a-f-]{36}$/);
});

test("checks assertions against the response (#48)", async ({ page }) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/search?q=cats`);
  await page.getByRole("tab", { name: /Assertions/ }).click();
  await page.getByLabel("Assertion target 1").fill("res.status");
  await page.getByLabel("Assertion expected value 1").fill("200");
  await page.getByLabel("Assertion target 2").fill("res.body.query.q");
  await page.getByLabel("Assertion expected value 2").fill("dogs");
  await page.getByLabel("Assertion target 3").fill("res.body.query");
  await page.getByLabel("Assertion operator 3").selectOption("isType");
  await page.getByLabel("Assertion expected value 3").fill("object");
  await expect(page.getByRole("tab", { name: "Assertions 3" })).toBeVisible();
  await send(page);

  const tab = page.getByRole("tab", { name: /^Tests/ });
  await expect(tab).toHaveText("Tests2/3");
  await tab.click();
  const results = page.getByRole("list", { name: "Test results" });
  await expect(results.getByRole("listitem")).toHaveCount(3);
  await expect(results.getByRole("listitem").nth(1)).toContainText(
    'res.body.query.q eq dogsgot "cats"',
  );
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByText("2/3 passed")).toBeVisible();
});

test("keeps cookies in a jar and sends them with later requests", async ({
  page,
}) => {
  // The echo server sets sid=abc123 and theme=dark on every response.
  await page.getByLabel("Request URL").fill(`${ECHO}/login`);
  await send(page);
  expect((await echoed(page)).headers.cookie).toBeUndefined();
  await page.getByRole("tab", { name: /Cookies/ }).click();
  await expect(page.getByText("Saved to the cookie jar")).toBeVisible();
  await expect(page.getByLabel("Manage cookies")).toContainText("2");

  await page.getByLabel("Request URL").fill(`${ECHO}/me`);
  await send(page);
  await page.getByRole("tab", { name: /Body/ }).last().click();
  expect((await echoed(page)).headers.cookie).toBe("sid=abc123; theme=dark");

  // Edit and delete cookies in the Cookies dialog.
  await page.getByLabel("Manage cookies").click();
  const dialog = page.getByRole("dialog", { name: "Cookies" });
  const domain = dialog.getByRole("region", { name: "Cookies for localhost" });
  await expect(domain.getByRole("row")).toHaveCount(3);
  await domain.getByLabel("Value of sid for localhost").fill("edited");
  await domain.getByLabel("Delete theme for localhost").click();
  await dialog.getByLabel("New cookie domain").fill("localhost");
  await dialog.getByLabel("New cookie name").fill("extra");
  await dialog.getByLabel("New cookie value").fill("1");
  await dialog.getByRole("button", { name: "Add cookie" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();

  // The page reloads with the jar; the request sends the edited cookies.
  await page.reload();
  await page.getByLabel("Request URL").fill(`${ECHO}/me?status=201`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("201 Created")).toBeVisible();
  expect((await echoed(page)).headers.cookie).toBe("sid=edited; extra=1");

  // A request can opt out in its Settings tab.
  await page.getByRole("tab", { name: /Settings/ }).click();
  await page.getByLabel("Send cookies from the cookie jar").uncheck();
  await page.getByLabel("Request URL").fill(`${ECHO}/me`);
  await send(page);
  expect((await echoed(page)).headers.cookie).toBeUndefined();

  // Clear all, with a second click to confirm.
  await page.getByLabel("Manage cookies").click();
  await dialog.getByRole("button", { name: "Clear all" }).click();
  await dialog
    .getByRole("button", { name: "Click again to delete every cookie" })
    .click();
  await expect(dialog.getByText("No cookies yet")).toBeVisible();
});

test("keeps bulk edit in sync across URL edits, tabs, and colon keys (#146)", async ({
  page,
}) => {
  const url = page.getByLabel("Request URL");
  await url.fill("http://a.test/one?alpha=1");
  await page.getByRole("button", { name: "Bulk edit" }).click();
  const editor = page.getByLabel("Query parameters bulk editor");
  await expect(editor).toHaveValue("alpha: 1");

  // Editing the URL bar while bulk edit is open refreshes the editor text.
  await url.fill("http://b.test/two?beta=2");
  await expect(editor).toHaveValue("beta: 2");
  await editor.fill("beta: 2x");
  await expect(url).toHaveValue("http://b.test/two?beta=2x");

  // Opening a new tab does not carry over the previous tab's bulk editor.
  await page.getByRole("button", { name: "New tab" }).click();
  await expect(page.getByRole("button", { name: "Bulk edit" })).toBeVisible();
  await url.fill("http://c.test/three?gamma=3");
  await page.getByRole("button", { name: "Bulk edit" }).click();
  await expect(editor).toHaveValue("gamma: 3");
  await page.getByRole("button", { name: "Key-value edit" }).click();

  // Opening and closing bulk edit without typing preserves keys containing ':'.
  await url.fill("http://a.test/?filter:name=x");
  await page.getByRole("button", { name: "Bulk edit" }).click();
  await expect(editor).toHaveValue("filter:name: x");
  await page.getByRole("button", { name: "Key-value edit" }).click();
  await expect(url).toHaveValue("http://a.test/?filter:name=x");
});

test("does not carry form files between tabs in bulk edit", async ({
  page,
}) => {
  async function attach(file: string) {
    await page.getByLabel("Request URL").fill(`${ECHO}/upload`);
    await page.getByRole("tab", { name: /^Body/ }).click();
    await page.getByRole("radio", { name: "form-data" }).check();
    await page.getByLabel("Form data key 1").fill("avatar");
    await page.getByLabel("Form data type 1").selectOption("file");
    await page.getByLabel("Form data file 1").setInputFiles({
      name: file,
      mimeType: "text/plain",
      buffer: Buffer.from(file),
    });
    await expect(page.getByText(file)).toBeVisible();
  }
  const tabs = page
    .getByRole("tablist", { name: "Open requests" })
    .getByRole("tab");

  await attach("A.txt");
  await page.getByRole("button", { name: "New tab" }).click();
  await attach("B.txt");

  await tabs.first().click();
  await page.getByRole("button", { name: "Bulk edit" }).click();
  await tabs.last().click();
  const editor = page.getByLabel("Form data bulk editor");
  if (await editor.isVisible()) {
    await editor.fill("avatar: @file\nextra: 1");
    await page.getByRole("button", { name: "Key-value edit" }).click();
  }
  await expect(page.getByText("B.txt")).toBeVisible();
  await expect(page.getByText("A.txt")).toHaveCount(0);
});
