import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";
import { clickSend } from "./send";

const ECHO = `http://localhost:${ECHO_PORT}`;

async function send(page: Page) {
  await clickSend(page);
  await expect(page.getByLabel("Response status")).toContainText("200");
}

async function saveAs(page: Page, name: string, collection?: string) {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Save request" });
  await dialog.getByLabel("Request name").fill(name);
  if (collection) await dialog.getByLabel("Collection name").fill(collection);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeHidden();
}

const tree = (page: Page) => page.getByRole("tree", { name: "Collections" });
const item = (page: Page, name: string) =>
  tree(page).getByRole("treeitem", { name, exact: true });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

test("save, reopen, update and organise requests in collections", async ({
  page,
}) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/users`);
  await saveAs(page, "List users", "Demo API");
  await expect(item(page, "Demo API")).toBeVisible();
  await expect(item(page, "List users")).toBeVisible();
  await expect(page.getByLabel("Request name")).toHaveValue("List users");

  // Editing marks the request dirty; Save (or Ctrl+S) updates it in place.
  await page.getByLabel("HTTP method").selectOption("POST");
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Unsaved changes")).toBeHidden();

  // A new request, saved alongside.
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByLabel("Request URL").fill(`${ECHO}/health`);
  await saveAs(page, "Health");

  // Reopen the first one.
  await item(page, "List users").click();
  await expect(page.getByLabel("Request URL")).toHaveValue(`${ECHO}/users`);
  await expect(page.getByLabel("HTTP method")).toHaveValue("POST");

  // Add a folder, rename it, and drag a request into it.
  await item(page, "Demo API").hover();
  await page.getByRole("button", { name: "Actions for Demo API" }).click();
  await page.getByRole("menuitem", { name: "Add folder" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Admin");
  await page.keyboard.press("Enter");
  await item(page, "Health")
    .locator("> div")
    .dragTo(item(page, "Admin").locator("> div"));
  await expect(
    item(page, "Admin").getByRole("treeitem", { name: "Health" }),
  ).toBeVisible();

  // Rename and duplicate.
  await item(page, "List users").hover();
  await page.getByRole("button", { name: "Actions for List users" }).click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("All users");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Request name")).toHaveValue("All users");
  await item(page, "All users").hover();
  await page.getByRole("button", { name: "Actions for All users" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(item(page, "All users copy")).toBeVisible();

  // Delete needs a confirming click.
  await item(page, "All users copy").hover();
  await page
    .getByRole("button", { name: "Actions for All users copy" })
    .click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await item(page, "All users copy")
    .getByRole("button", { name: "Delete" })
    .click();
  await expect(item(page, "All users copy")).toHaveCount(0);

  // Everything survives a reload.
  await page.reload();
  await expect(item(page, "All users")).toBeVisible();
  await expect(
    item(page, "Admin").getByRole("treeitem", { name: "Health" }),
  ).toBeVisible();
});

test("adds a new request inside a collection and a folder", async ({
  page,
}) => {
  await page.getByRole("button", { name: "New collection" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Shop");
  await page.keyboard.press("Enter");

  // The + on a collection row adds a request and opens it, ready to name.
  await item(page, "Shop").hover();
  await page.getByRole("button", { name: "Add request to Shop" }).click();
  await page
    .getByRole("textbox", { name: "Name", exact: true })
    .fill("List products");
  await page.keyboard.press("Enter");
  await expect(
    item(page, "Shop").getByRole("treeitem", { name: "List products" }),
  ).toBeVisible();
  await expect(page.getByLabel("Request name")).toHaveValue("List products");
  await expect(page.getByLabel("Request URL")).toHaveValue("");
  await page.getByLabel("Request URL").fill(`${ECHO}/products`);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Unsaved changes")).toBeHidden();

  // Folders have it in their actions menu too.
  await item(page, "Shop").hover();
  await page.getByRole("button", { name: "Actions for Shop" }).click();
  await page.getByRole("menuitem", { name: "Add folder" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Orders");
  await page.keyboard.press("Enter");
  await item(page, "Orders").hover();
  await page.getByRole("button", { name: "Actions for Orders" }).click();
  await page.getByRole("menuitem", { name: "Add request" }).click();
  await page.keyboard.press("Enter");
  await expect(
    item(page, "Orders").getByRole("treeitem", { name: "New request" }),
  ).toBeVisible();
  await expect(page.getByLabel("Request name")).toHaveValue("New request");

  await page.reload();
  await item(page, "List products").click();
  await expect(page.getByLabel("Request URL")).toHaveValue(`${ECHO}/products`);
});

test("opens requests in tabs and asks before closing unsaved edits", async ({
  page,
}) => {
  const tabs = page.getByRole("tablist", { name: "Open requests" });
  const tab = (name: string) => tabs.getByRole("tab", { name, exact: true });
  const url = page.getByLabel("Request URL");

  await url.fill(`${ECHO}/a`);
  await saveAs(page, "A", "Demo API");
  await page.getByRole("button", { name: "New tab" }).click();
  await url.fill(`${ECHO}/b`);
  await saveAs(page, "B");
  await expect(tabs.getByRole("tab")).toHaveCount(2);

  // Each tab keeps its own edits and response.
  await url.fill(`${ECHO}/b-edited`);
  await expect(tab("B").getByLabel("Unsaved changes")).toBeVisible();
  await item(page, "A").click();
  await expect(tab("A")).toHaveAttribute("aria-selected", "true");
  await expect(url).toHaveValue(`${ECHO}/a`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Response status")).toContainText("200");
  await tab("B").click();
  await expect(url).toHaveValue(`${ECHO}/b-edited`);
  await expect(page.getByText("No response yet")).toBeVisible();
  await tab("A").click();
  await expect(page.getByLabel("Response status")).toContainText("200");

  // Opening a request that's already open focuses its tab.
  await item(page, "B").click();
  await expect(tabs.getByRole("tab")).toHaveCount(2);
  await expect(tab("B")).toHaveAttribute("aria-selected", "true");

  // Tabs (drafts, not responses) survive a reload.
  await page.reload();
  await expect(tabs.getByRole("tab")).toHaveCount(2);
  await expect(url).toHaveValue(`${ECHO}/b-edited`);

  // Closing unsaved edits asks first; Cancel keeps the tab.
  const prompt = page.getByRole("dialog", { name: "Unsaved changes" });
  await page.getByRole("button", { name: "Close B" }).click();
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: "Cancel" }).click();
  await expect(tabs.getByRole("tab")).toHaveCount(2);

  // Save stores the edits, then closes.
  await page.getByRole("button", { name: "Close B" }).click();
  await prompt.getByRole("button", { name: "Save", exact: true }).click();
  await expect(tabs.getByRole("tab")).toHaveCount(1);
  await expect(url).toHaveValue(`${ECHO}/a`);
  await item(page, "B").click();
  await expect(url).toHaveValue(`${ECHO}/b-edited`);

  // Close without saving discards them; middle-click closes too.
  await url.fill(`${ECHO}/b-lost`);
  await page.getByRole("button", { name: "Close B" }).click();
  await prompt.getByRole("button", { name: "Close without saving" }).click();
  await expect(tabs.getByRole("tab")).toHaveCount(1);
  await item(page, "B").click();
  await expect(url).toHaveValue(`${ECHO}/b-edited`);
  await tab("A").click({ button: "middle" });
  await expect(tabs.getByRole("tab")).toHaveCount(1);
  await expect(tab("B")).toBeVisible();
});

test("history records sent requests and reopens them", async ({ page }) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/one`);
  await send(page);
  await page.getByLabel("HTTP method").selectOption("DELETE");
  await page.getByLabel("Request URL").fill(`${ECHO}/two?status=404`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("404 Not Found")).toBeVisible();

  await page.getByRole("tab", { name: "History" }).click();
  const history = page.getByLabel("History");
  await expect(history.getByRole("button")).toHaveCount(6); // 2 entries, each with compare and delete
  await expect(history.getByRole("button").first()).toContainText("DEL");
  await expect(history.getByRole("button").first()).toContainText("404");

  await history
    .getByRole("button", { name: new RegExp(`${ECHO}/one`) })
    .click();
  await expect(page.getByLabel("Request URL")).toHaveValue(`${ECHO}/one`);
  await expect(page.getByLabel("HTTP method")).toHaveValue("GET");

  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(page.getByText("No history yet")).toBeVisible();
});

test("code drawer shows snippets in many languages and remembers the last one", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Manage environments" }).click();
  const dialog = page.getByRole("dialog", { name: "Manage environments" });
  await dialog
    .getByRole("button", { name: "Development", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Set active" }).click();
  await dialog.getByRole("button", { name: "Close" }).click();

  await page.getByLabel("HTTP method").selectOption("POST");
  await page.getByLabel("Request URL").fill("{{baseUrl}}/items");
  await page.getByRole("tab", { name: /Auth/ }).click();
  await page.getByLabel("Auth type").selectOption("bearer");
  await page.getByLabel("Bearer token").fill("{{token}}");

  await page.getByRole("button", { name: "Code", exact: true }).click();
  const code = page.getByRole("textbox", { name: "Generated code" });
  await expect(code).toContainText("curl");
  await expect(code).toContainText("'http://localhost:4000/items'");
  await expect(code).toContainText("Authorization: Bearer dev-token");

  await page.getByLabel("Resolve variables").uncheck();
  await expect(code).toContainText("'{{baseUrl}}/items'");

  const language = page.getByLabel("Language");
  await language.selectOption({ label: "Python (requests)" });
  await expect(code).toContainText("import requests");
  await language.selectOption({ label: "Go (net/http)" });
  await expect(code).toContainText('http.NewRequest("POST"');
  await language.selectOption({ label: "JavaScript (fetch)" });
  await expect(code).toContainText("await fetch(");

  await page.getByRole("button", { name: "Copy" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "await fetch(",
  );

  await page.getByRole("button", { name: "Close code snippet" }).click();
  await expect(code).toBeHidden();

  // The last language chosen is remembered.
  await page.getByRole("button", { name: "Code", exact: true }).click();
  await expect(language).toHaveValue("fetch");
});

test("collections export to and import from Postman JSON", async ({ page }) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/export-me`);
  await saveAs(page, "Exported request", "Round trip");

  await item(page, "Round trip").hover();
  await page.getByRole("button", { name: "Actions for Round trip" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export collection" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(
    "Round_trip.postman_collection.json",
  );
  const exported = JSON.parse(readFileSync(await download.path(), "utf8"));
  expect(exported.info.schema).toContain("v2.1.0");
  expect(exported.item[0]).toMatchObject({
    name: "Exported request",
    request: { method: "GET", url: { raw: `${ECHO}/export-me` } },
  });

  // Import a hand-written collection with a folder.
  exported.info.name = "Imported copy";
  exported.item = [{ name: "Nested", item: exported.item }];
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  await dialog.getByLabel("File to import").setInputFiles({
    name: "copy.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  await expect(dialog.getByLabel("Import preview")).toContainText(
    "found 1 request in 2 folders",
  );
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText(
    'Imported "Imported copy"',
  );
  await dialog.getByRole("button", { name: "Done" }).click();
  const imported = item(page, "Imported copy");
  await expect(
    imported.getByRole("treeitem", { name: "Nested" }),
  ).toBeVisible();
  await imported.getByRole("treeitem", { name: "Exported request" }).click();
  await expect(page.getByLabel("Request URL")).toHaveValue(`${ECHO}/export-me`);

  // Bad files get a readable error, and nothing to import.
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await dialog.getByLabel("File to import").setInputFiles({
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from("{nope"),
  });
  await expect(dialog.getByLabel("Import preview")).toContainText(
    "isn't valid JSON",
  );
  await expect(
    dialog.getByRole("button", { name: "Import", exact: true }),
  ).toBeDisabled();
});

test("requests inherit auth from their folder or collection", async ({
  page,
}) => {
  const echoed = async () => {
    await send(page);
    await page.getByRole("button", { name: "Raw" }).click();
    const text = await page
      .getByRole("textbox", { name: "Response body" })
      .innerText();
    await page.getByRole("button", { name: "Pretty" }).click();
    return JSON.parse(text);
  };
  const editAuth = async (name: string) => {
    await item(page, name).hover();
    await page.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Auth…" }).click();
    return page.getByRole("dialog", { name: `Auth for ${name}` });
  };

  await page.getByRole("button", { name: "New collection" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Shop");
  await page.keyboard.press("Enter");

  // Set a bearer token once, on the collection.
  let dialog = await editAuth("Shop");
  await expect(dialog.getByLabel("Auth type")).toHaveValue("none");
  await dialog.getByLabel("Auth type").selectOption("bearer");
  await dialog.getByLabel("Bearer token").fill("shop-token");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();

  // A new request in it inherits that.
  await item(page, "Shop").hover();
  await page.getByRole("button", { name: "Add request to Shop" }).click();
  await page.keyboard.press("Enter");
  await page.getByLabel("Request URL").fill(`${ECHO}/products`);
  await page.getByRole("tab", { name: /Auth/ }).click();
  await expect(page.getByLabel("Auth type")).toHaveValue("inherit");
  await expect(page.getByLabel("Inherited auth")).toContainText(
    "Uses Bearer token from the collection Shop.",
  );
  expect((await echoed()).headers.authorization).toBe("Bearer shop-token");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Unsaved changes")).toBeHidden();

  // A folder can set its own, which its requests use instead.
  await item(page, "Shop").hover();
  await page.getByRole("button", { name: "Actions for Shop" }).click();
  await page.getByRole("menuitem", { name: "Add folder" }).click();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill("Admin");
  await page.keyboard.press("Enter");
  dialog = await editAuth("Admin");
  await expect(dialog.getByLabel("Auth type")).toHaveValue("inherit");
  await dialog.getByLabel("Auth type").selectOption("basic");
  await dialog.getByLabel("Username").fill("ada");
  await dialog.getByLabel("Password").fill("pw");
  await dialog.getByRole("button", { name: "Save" }).click();

  await item(page, "Admin").hover();
  await page.getByRole("button", { name: "Actions for Admin" }).click();
  await page.getByRole("menuitem", { name: "Add request" }).click();
  await page.keyboard.press("Enter");
  await page.getByLabel("Request URL").fill(`${ECHO}/admin`);
  await page.getByRole("tab", { name: /Auth/ }).click();
  await expect(page.getByLabel("Inherited auth")).toContainText(
    "Uses Basic auth from the folder Admin.",
  );
  expect((await echoed()).headers.authorization).toBe(
    `Basic ${Buffer.from("ada:pw").toString("base64")}`,
  );

  // "Edit it there" opens the folder's auth; changing it applies at once.
  await page.getByRole("button", { name: "Edit it there" }).click();
  dialog = page.getByRole("dialog", { name: "Auth for Admin" });
  await dialog.getByLabel("Auth type").selectOption("inherit");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByLabel("Inherited auth")).toContainText(
    "Uses Bearer token from the collection Shop.",
  );
  expect((await echoed()).headers.authorization).toBe("Bearer shop-token");

  // A request's own auth still wins.
  await page.getByLabel("Auth type").selectOption("none");
  expect((await echoed()).headers.authorization).toBeUndefined();

  // Exported to Postman, the auth stays on the collection.
  await item(page, "Shop").hover();
  await page.getByRole("button", { name: "Actions for Shop" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export collection" }).click();
  const pm = JSON.parse(
    readFileSync((await (await downloadPromise).path())!, "utf8"),
  );
  expect(pm.auth).toMatchObject({ type: "bearer" });
  expect(pm.item[0].request).not.toHaveProperty("auth");
});
