import { expect, test } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";
import { clickSend } from "./send";

const ECHO = `http://localhost:${ECHO_PORT}`;

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

test("sends a GraphQL query with variables and a chosen operation", async ({
  page,
}) => {
  await page.getByLabel("Request URL").fill(`${ECHO}/graphql`);
  await page.getByRole("tab", { name: "Body" }).click();
  await page.getByRole("radio", { name: "GraphQL" }).check();
  await expect(page.getByLabel("HTTP method")).toHaveValue("POST");

  const query = page.getByLabel("GraphQL query");
  await query.click();
  await page.keyboard.insertText("query A { a } query B($n: Int) { b(n: $n) }");
  await page.getByLabel("Operation").selectOption("B");

  const variables = page.getByLabel("GraphQL variables");
  await variables.click();
  await page.keyboard.insertText('{"n": 5}');

  const sent = page.waitForRequest("**/api/proxy");
  await clickSend(page);
  const proxied = (await sent).postDataJSON();
  expect(proxied.headers).toContainEqual(["Content-Type", "application/json"]);
  expect(JSON.parse(proxied.body.text)).toEqual({
    query: "query A { a } query B($n: Int) { b(n: $n) }",
    variables: { n: 5 },
    operationName: "B",
  });

  // Invalid variables are reported instead of being sent.
  await variables.fill("{oops");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(
    page.getByText(/GraphQL variables aren't valid JSON/).first(),
  ).toBeVisible();
});
