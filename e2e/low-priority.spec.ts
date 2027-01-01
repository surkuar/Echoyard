import { expect, test } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";
import { clickSend } from "./send";

const ECHO = `http://localhost:${ECHO_PORT}`;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

test("filters a response with JSONPath and shows timings", async ({ page }) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/filter?a=1`);
  await clickSend(page);
  const filter = page.getByLabel("Filter response with JSONPath");
  await filter.fill("$.query.a");
  await expect(page.getByText("1 result", { exact: true })).toBeVisible();
  await expect(page.getByRole("tree")).not.toContainText("headers");
  await filter.fill("$.query[");
  await expect(page.getByText(/Expected an index or a name/)).toBeVisible();

  await page.locator("[aria-describedby=response-timings]").hover();
  await expect(page.getByRole("tooltip")).toContainText("Waiting (TTFB)");

  // The filter is remembered for the request.
  await filter.fill("$.path");
  await clickSend(page);
  await expect(filter).toHaveValue("$.path");
});

test("sends, switches tabs and runs commands from the keyboard", async ({
  page,
}) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/keys`);
  await page.getByRole("tab", { name: "Body" }).click();
  await page.getByRole("radio", { name: "raw" }).check();
  await page.getByRole("textbox", { name: "Raw body" }).click();
  const reply = page.waitForResponse("**/api/proxy");
  await page.keyboard.press("Control+Enter");
  await reply;

  const tabs = page.getByRole("tablist", { name: "Open requests" });
  await page.keyboard.press("Alt+t");
  await expect(tabs.getByRole("tab")).toHaveCount(2);
  await page.keyboard.press("Alt+w");
  await expect(tabs.getByRole("tab")).toHaveCount(1);
  await page.keyboard.press("Control+l");
  await expect(page.getByLabel("Request URL")).toBeFocused();

  await page.keyboard.press("Control+/");
  await expect(
    page.getByRole("dialog", { name: "Keyboard shortcuts" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await page.keyboard.type("theme dark");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  await expect(page.locator("html")).toHaveClass(/dark/);
});

test("writes and previews a request's docs", async ({ page }) => {
  await page.getByRole("tab", { name: "Docs" }).click();
  await page.getByRole("textbox", { name: "Docs" }).click();
  await page.keyboard.insertText("# Heading\n\n<img src=x> **bold**");
  await page.getByRole("button", { name: "preview" }).click();
  const preview = page.getByLabel("Docs preview");
  await expect(preview.getByRole("heading", { name: "Heading" })).toBeVisible();
  await expect(preview.locator("strong")).toHaveText("bold");
  await expect(preview.locator("img")).toHaveCount(0);
});

test("compares two responses", async ({ page }) => {
  const url = page.getByLabel("Request URL");
  await url.fill(`${ECHO}/compare?a=1`);
  // The first send sets cookies that the later two both carry.
  await clickSend(page);
  await clickSend(page);
  await clickSend(page);

  // The same request's earlier response is picked for the left side.
  await page.getByRole("button", { name: "Compare with…" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Compare responses" });
  await expect(dialog.getByRole("region", { name: "Status" })).toContainText(
    "the same",
  );
  await expect(dialog.getByRole("region", { name: "Body" })).toContainText(
    "the same",
  );
  await dialog.getByRole("button", { name: "Close" }).click();

  await url.fill(`${ECHO}/compare?a=2&status=201`);
  await clickSend(page);
  await page.getByRole("button", { name: "Compare with…" }).first().click();
  // Nothing earlier matches this URL, so the left side is chosen by hand.
  const left = dialog.getByLabel("Left response");
  await expect(left).toHaveValue("");
  await left.selectOption({ index: 3 });
  await expect(dialog.getByRole("region", { name: "Status" })).toContainText(
    "different",
  );
  await expect(
    dialog.getByRole("textbox", { name: "Left body" }),
  ).toContainText('"a": "1"');
  await expect(
    dialog.getByRole("textbox", { name: "Right body" }),
  ).toContainText('"a": "2"');
  await dialog.getByRole("button", { name: "Close" }).click();

  // And from a History entry, against the one before it.
  await page.getByRole("tab", { name: "History" }).click();
  const history = page.getByLabel("History", { exact: true });
  await history
    .getByRole("button", { name: "Compare with…", exact: true })
    .nth(1)
    .click();
  await expect(dialog.getByRole("region", { name: "Body" })).toContainText(
    "the same",
  );
});

test("sets a variable from a response value (#89)", async ({ page }) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/capture?id=42`);
  await clickSend(page);
  await page.getByRole("button", { name: "Set id as variable" }).click();
  const dialog = page.getByRole("dialog", { name: "Set as variable" });
  await dialog.getByLabel("Name").fill("itemId");
  await dialog.getByLabel("Set it again after every send").check();
  await dialog.getByRole("button", { name: "Set variable" }).click();

  // The rule follows the response, and the next request can use the value.
  await page.getByRole("tab", { name: /Variables/ }).click();
  await expect(page.getByLabel("Capture target 1")).toHaveValue(
    "res.body.query.id",
  );
  await page.getByLabel("Request URL").fill(`${ECHO}/capture?id=43`);
  await clickSend(page);
  await page.getByLabel("Request URL").fill(`${ECHO}/next?was={{itemId}}`);
  await clickSend(page);
  await expect(page.getByRole("tree")).toContainText('"was": "43"');
});

test("saves a response as an example and mocks it (#88)", async ({ page }) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/pets?limit=1`);
  await clickSend(page);
  await page.getByRole("button", { name: "Save as example" }).click();
  const dialog = page.getByRole("dialog", { name: "Save as example" });
  await dialog.getByLabel("Name").fill("One pet");
  await dialog.getByRole("button", { name: "Save example" }).click();

  await page.getByRole("button", { name: "Save", exact: true }).click();
  const save = page.getByRole("dialog", { name: "Save request" });
  await save.getByLabel("Collection name").fill("Shop");
  await save.getByRole("button", { name: "Save", exact: true }).click();

  await page.getByRole("button", { name: /200 One pet/ }).click();
  await expect(page.getByText("not a new response")).toBeVisible();
  await expect(page.getByRole("tree", { name: "JSON response" })).toContainText(
    '"path": "/pets"',
  );

  await page.getByRole("button", { name: "Actions for Shop" }).click();
  await page.getByRole("menuitem", { name: "Create mock server" }).click();
  await expect(page.getByRole("tab", { name: "Mocks" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByLabel("Enable GET /pets")).toBeChecked();

  // Deleting an example requires a separate confirmation (#135).
  await page.getByRole("tab", { name: "Collections" }).click();
  const example = page.getByRole("button", { name: /200 One pet/ });
  const ask = page.getByRole("button", { name: "Delete example One pet" });
  await ask.click();
  await expect(example).toBeVisible();
  await page
    .getByRole("button", { name: "Cancel delete example One pet" })
    .click();
  await expect(example).toBeVisible();
  await ask.click();
  await page
    .getByRole("button", { name: "Confirm delete example One pet" })
    .click();
  await expect(example).toHaveCount(0);
});

test("shows an event stream as it arrives, and cancels it (#92)", async ({
  page,
}) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/sse?hold=1`);
  await page.getByRole("button", { name: "Send" }).click();
  const events = page.getByRole("list", { name: "Events" });
  await expect(events.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByText("Streaming… · 2 events")).toBeVisible();
  await events.getByRole("button", { name: /greeting/ }).click();
  await expect(events).toContainText('"hello": "world"');
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Cancelled · 2 events")).toBeVisible();
});

test("adds response assertions without replacing existing rows (#137)", async ({
  page,
}) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/capture?id=42`);
  await clickSend(page);
  await page.getByRole("button", { name: "Add assertion for id" }).click();
  const dialog = page.getByRole("dialog", { name: "Add assertion" });
  await expect(
    dialog.getByText("res.body.query.id", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Operator")).toHaveValue("eq");
  await expect(dialog.getByLabel("Expected value")).toHaveValue("42");
  await dialog.getByRole("button", { name: "Add assertion" }).click();

  await page.getByRole("button", { name: "Add status assertion" }).click();
  await dialog.getByLabel("Operator").selectOption("isType");
  await expect(dialog.getByLabel("Expected value")).toHaveValue("number");
  await dialog.getByRole("button", { name: "Add assertion" }).click();

  await page.getByRole("tab", { name: /^Headers \(/ }).click();
  await page
    .getByRole("button", { name: /Add assertion for header content-type/i })
    .click();
  await dialog.getByLabel("Operator").selectOption("contains");
  await dialog.getByLabel("Expected value").fill("json");
  await dialog.getByRole("button", { name: "Add assertion" }).click();

  await page.getByRole("button", { name: "Add status assertion" }).click();
  await dialog.getByLabel("Operator").selectOption("isDefined");
  await expect(dialog.getByLabel("Expected value")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("tab", { name: "Assertions 3" }).click();
  await expect(page.getByLabel("Assertion target 1")).toHaveValue(
    "res.body.query.id",
  );
  await expect(page.getByLabel("Assertion target 2")).toHaveValue("res.status");
  await expect(page.getByLabel("Assertion target 3")).toHaveValue(
    "res.headers.content-type",
  );
  await clickSend(page);
  await expect(page.getByRole("tab", { name: /^Tests/ })).toHaveText(
    "Tests3/3",
  );
});

test("warns about placeholders in a picked assertion's expected value", async ({
  page,
}) => {
  await page
    .getByLabel("Request URL")
    .fill(`${ECHO}/capture?id=${encodeURIComponent("{{$guid}}")}`);
  await clickSend(page);
  await page.getByRole("button", { name: "Add assertion for id" }).click();
  const dialog = page.getByRole("dialog", { name: "Add assertion" });
  await expect(dialog.getByLabel("Expected value")).toHaveValue("{{$guid}}");
  await expect(dialog.getByRole("alert")).toContainText("substituted");
  await dialog.getByLabel("Expected value").fill("literal");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
});
