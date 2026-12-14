import { expect, test } from "@playwright/test";
import { buildSchema, graphql } from "graphql";
import { introspectionQuery } from "../src/lib/graphqlSchema";

const schema = buildSchema(`
  type User { name: String! email: String }
  type Query { viewer: User }
`);

test("fetches a schema, suggests its fields and shows its docs", async ({
  page,
}) => {
  const reply = JSON.stringify(
    await graphql({ schema, source: introspectionQuery() }),
  );
  // The server's reply to the introspection query.
  await page.route("**/api/proxy", (route) =>
    route.fulfill({
      json: {
        ok: true,
        status: 200,
        statusText: "OK",
        headers: [["content-type", "application/json"]],
        cookies: [],
        body: reply,
        bodyEncoding: "utf8",
        sizeBytes: reply.length,
        timeMs: 1,
        url: "https://api.test/graphql",
        redirected: false,
      },
    }),
  );
  await page.goto("/");
  await page.getByLabel("Request URL").fill("https://api.test/graphql");
  await page.getByRole("tab", { name: "Body" }).click();
  await page.getByRole("radio", { name: "GraphQL" }).check();

  const sent = page.waitForRequest("**/api/proxy");
  await page.getByRole("button", { name: "Fetch schema" }).click();
  expect((await sent).postData()).toContain("__schema");
  await expect(page.getByText(/Schema: \d+ types/)).toBeVisible();

  const query = page.getByRole("textbox", { name: "GraphQL query" });
  await query.click();
  await query.pressSequentially("{ vie");
  await page.getByRole("option", { name: /viewer/ }).click();
  await expect(query).toContainText("viewer");

  await page.getByRole("button", { name: "Docs" }).click();
  const docs = page.getByRole("region", { name: "Schema docs" });
  await docs.getByRole("button", { name: "Query", exact: true }).click();
  await docs.getByRole("button", { name: "User", exact: true }).click();
  await expect(docs).toContainText("email: String");
  await docs.getByRole("button", { name: "Back" }).click();
  await expect(docs).toContainText("viewer");
});
