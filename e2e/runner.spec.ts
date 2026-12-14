import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";

const ECHO = `http://localhost:${ECHO_PORT}`;

const status = (expected: string, id = "s") => ({
  id,
  enabled: true,
  target: "res.status",
  operator: "eq",
  expected,
});

function request(
  id: string,
  name: string,
  method: string,
  url: string,
  assertions: object[],
) {
  return {
    id,
    type: "request",
    request: {
      id: `d-${id}`,
      savedId: id,
      name,
      method,
      url,
      params: [],
      headers: [],
      auth: { type: "none" },
      body: {
        mode: "none",
        raw: "",
        rawLanguage: "json",
        formData: [],
        urlencoded: [],
      },
      assertions,
    },
  };
}

/** A collection with three requests (one fails) and a "Local" environment. */
async function seed(page: Page) {
  const state = {
    activeEnvironmentId: "env",
    environments: [
      {
        id: "env",
        name: "Local",
        variables: [
          { id: "v1", key: "host", value: ECHO, enabled: true },
          { id: "v2", key: "user", value: "env-user", enabled: true },
        ],
      },
    ],
    collections: [
      {
        id: "shop",
        type: "folder",
        name: "Shop",
        children: [
          request("login", "Login", "POST", "{{host}}/login?user={{user}}", [
            status("200"),
            {
              id: "u",
              enabled: true,
              target: "res.body.query.user",
              operator: "eq",
              expected: "{{user}}",
            },
          ]),
          {
            id: "orders",
            type: "folder",
            name: "Orders",
            children: [
              request(
                "missing",
                "Missing",
                "GET",
                "{{host}}/orders/9?status=404",
                [status("200")],
              ),
              request("list", "List orders", "GET", "{{host}}/orders", [
                status("200"),
              ]),
            ],
          },
        ],
      },
    ],
    history: [],
  };
  await page.evaluate((s) => {
    localStorage.setItem("echoyard", JSON.stringify({ state: s, version: 3 }));
  }, state);
  await page.reload();
}

async function openRunner(page: Page) {
  const shop = page
    .getByRole("tree", { name: "Collections" })
    .getByRole("treeitem", { name: "Shop", exact: true });
  await shop.hover();
  await page.getByRole("button", { name: "Actions for Shop" }).click();
  await page.getByRole("menuitem", { name: "Run…" }).click();
  return page.getByRole("dialog", { name: "Run Shop" });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
  await seed(page);
});

test("runs a collection and reports its assertions", async ({ page }) => {
  const runner = await openRunner(page);
  await expect(runner.getByLabel("Environment")).toHaveValue("env");
  const summary = runner.getByLabel("Run summary");
  await runner.getByRole("button", { name: "Run 3 requests" }).click();
  await expect(summary).toContainText("2 passed");
  await expect(summary).toContainText("1 failed");
  await expect(summary).toContainText("Assertions 3/4");
  const results = runner.getByRole("list", { name: "Results" });
  await expect(results.getByRole("button")).toHaveText([
    /Login.*200.*2\/2 assertions/,
    /Missing.*404.*0\/1 assertions/,
    /List orders.*200/,
  ]);

  // A result opens its assertions and response.
  await results.getByRole("button", { name: "Failed: Missing" }).click();
  const detail = runner.getByRole("region", { name: "Result details" });
  await expect(detail).toContainText("res.status eq 200");
  await expect(detail.getByLabel("Result response body")).toContainText(
    '"path": "/orders/9"',
  );

  // Reports.
  let download = page.waitForEvent("download");
  await runner.getByRole("button", { name: "Export JUnit XML" }).click();
  const xmlFile = await download;
  expect(xmlFile.suggestedFilename()).toMatch(
    /^shop-run-\d{4}-\d{2}-\d{2}\.xml$/,
  );
  const xml = readFileSync((await xmlFile.path())!, "utf8");
  expect(xml).toContain('<testsuites name="Shop" tests="3" failures="1"');
  expect(xml).toContain('name="GET Missing"');
  download = page.waitForEvent("download");
  await runner.getByRole("button", { name: "Export JSON" }).click();
  const json = JSON.parse(
    readFileSync((await (await download).path())!, "utf8"),
  );
  expect(json).toMatchObject({
    kind: "run-report",
    environment: "Local",
    totals: { requests: 3, passed: 2, failed: 1 },
  });

  // Runs stay out of History by default.
  await runner.getByRole("button", { name: "Close" }).click();
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByText("No history yet")).toBeVisible();
});

test("runs each data file row, in the chosen order, and can stop or cancel", async ({
  page,
}) => {
  const runner = await openRunner(page);
  const summary = runner.getByLabel("Run summary");
  const results = runner.getByRole("list", { name: "Results" });

  // Skip one request and move another to the top.
  await runner.getByLabel("Run Missing").uncheck();
  const order = runner.getByRole("list", { name: "Request order" });
  await order
    .getByRole("listitem")
    .filter({ hasText: "List orders" })
    .dragTo(order.getByRole("listitem").filter({ hasText: "Login" }));
  await expect(order.getByRole("listitem")).toHaveText([
    /List orders/,
    /Login/,
    /Missing/,
  ]);

  await runner.getByLabel("Data file").setInputFiles({
    name: "users.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("user\nada\nbob\n"),
  });
  await expect(runner.getByText("users.csv: 2 rows (user)")).toBeVisible();
  await runner.getByLabel("Add the requests to History").check();
  await runner.getByRole("button", { name: "Run 2 requests × 2" }).click();
  await expect(summary).toContainText("4 passed");
  await expect(results.getByText("Iteration 2")).toBeVisible();
  await expect(results.getByRole("button")).toHaveText([
    /List orders/,
    /Login.*2\/2/,
    /List orders/,
    /Login.*2\/2/,
  ]);
  await results.getByRole("button").nth(3).click();
  await expect(runner.getByLabel("Result response body")).toContainText(
    '"user": "bob"',
  );

  // Stop on the first failure.
  await runner.getByLabel("Add the requests to History").uncheck();
  await runner.getByRole("button", { name: "Remove data file" }).click();
  await runner.getByLabel("Run Missing").check();
  await runner.getByLabel("Stop on first failure").check();
  await runner.getByRole("button", { name: "Run 3 requests" }).click();
  await expect(summary).toContainText("Stopped at the first failure");
  await expect(results.getByRole("button")).toHaveCount(3);

  // Cancel during the delay between requests.
  await runner.getByLabel("Stop on first failure").uncheck();
  await runner.getByLabel("Delay (ms)").fill("5000");
  await runner.getByRole("button", { name: "Run 3 requests" }).click();
  await expect(results.getByRole("button")).toHaveCount(1);
  await runner.getByRole("button", { name: "Cancel run" }).click();
  await expect(summary).toContainText("Cancelled");
  await expect(results.getByRole("button")).toHaveCount(1);

  // Only the run that asked for it went to History.
  await runner.getByRole("button", { name: "Close" }).click();
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByText("4 requests")).toBeVisible();
});

test("values a script sets carry over to later requests in a run", async ({
  page,
}) => {
  // Login keeps a value; the last request sends it and checks it arrived.
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem("echoyard")!);
    const [login, orders] = data.state.collections[0].children;
    login.request.scripts = {
      post: 'vars.set("token", "t-" + res.json().query.user);',
    };
    const list = orders.children[1].request;
    list.url = "{{host}}/orders?token={{token}}";
    list.scripts = {
      post: 'test("got the token", () => assert(res.json().query.token === "t-env-user"));',
    };
    localStorage.setItem("echoyard", JSON.stringify(data));
  });
  await page.reload();

  const runner = await openRunner(page);
  await runner.getByRole("button", { name: "Run 3 requests" }).click();
  await expect(runner.getByLabel("Run summary")).toContainText(
    "Assertions 4/5",
  );
  await expect(
    runner.getByRole("list", { name: "Results" }).getByRole("button").nth(2),
  ).toHaveText(/List orders.*200.*2\/2 assertions/);
});
