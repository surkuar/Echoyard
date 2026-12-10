import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ECHO_PORT } from "../playwright.config";

const ECHO = `http://localhost:${ECHO_PORT}`;

/** Point the Development environment at ECHO and (optionally) a mock server. */
async function useDevelopment(
  page: Page,
  mockServer?: string,
  passthrough = false,
) {
  await page.getByRole("button", { name: "Manage environments" }).click();
  const dialog = page.getByRole("dialog", { name: "Manage environments" });
  await dialog
    .getByRole("button", { name: "Development", exact: true })
    .click();
  await dialog.getByLabel("Variables value 1").fill(ECHO);
  if (mockServer) {
    await dialog
      .getByLabel("Mock server")
      .selectOption({ label: `Mock server: ${mockServer}` });
    if (passthrough)
      await dialog
        .getByLabel("Send requests that no mock route matches to the real API")
        .check();
  }
  await dialog.getByRole("button", { name: "Set active" }).click();
  await dialog.getByRole("button", { name: "Close" }).click();
}

test("an environment's requests are answered by its mock server", async ({
  page,
  request,
}) => {
  const id = randomUUID();
  const name = `Users ${id.slice(0, 8)}`;
  const slug = `users-${id.slice(0, 8)}`;
  const saved = await request.put(`/api/mocks/${id}`, {
    data: {
      id,
      name,
      slug,
      routes: [
        {
          name: "Get user",
          method: "GET",
          path: "/users/:id",
          status: 200,
          body: '{"id": "{{params.id}}", "source": "mock"}',
          bodyLanguage: "json",
          headers: [],
          delayMs: 0,
        },
      ],
    },
  });
  expect(saved.ok()).toBe(true);

  // Other HTTP clients can call the mock directly.
  const direct = await request.get(`/api/mock/${slug}/users/9`);
  expect(await direct.json()).toEqual({ id: "9", source: "mock" });

  await page.goto("/");
  await useDevelopment(page, name, true);
  await expect(
    page.getByRole("button", { name: `Mocking with ${name}` }),
  ).toBeVisible();

  await page.getByLabel("Request URL").fill("{{baseUrl}}/users/42");
  await page.getByRole("button", { name: "Send" }).click();
  const status = page.getByLabel("Response status");
  await expect(status).toContainText("Mocked");
  await expect(status).toContainText("200");
  await expect(page.getByRole("tree", { name: "JSON response" })).toContainText(
    '"42"',
  );

  // With passthrough on, unmatched requests reach the real (echo) server.
  await page.getByLabel("Request URL").fill("{{baseUrl}}/posts");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("tree", { name: "JSON response" })).toContainText(
    '"/posts"',
  );
  await expect(status).not.toContainText("Mocked");

  await request.delete(`/api/mocks/${id}`);
});

test("a real response can be turned into a mock route", async ({ page }) => {
  const name = `Recorded ${randomUUID().slice(0, 8)}`;
  await page.goto("/");
  await page.getByLabel("Request URL").fill(`${ECHO}/orders/7`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Response status")).toContainText("200");

  await page.getByRole("button", { name: "Mock", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New mock route" });
  await expect(dialog.getByLabel("Mock path")).toHaveValue("/orders/7");
  const serverSelect = dialog.getByLabel("Mock server", { exact: true });
  await serverSelect.selectOption("__new__");
  await dialog.getByLabel("New server name").fill(name);
  await dialog.getByRole("button", { name: "Create mock" }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("tab", { name: "Mocks" }).click();
  await expect(
    page.getByRole("list", { name: `Routes of ${name}` }),
  ).toContainText("/orders/7");

  await useDevelopment(page, name);
  await page.getByLabel("Request URL").fill("{{baseUrl}}/orders/7");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Response status")).toContainText("Mocked");
  await expect(page.getByRole("tree", { name: "JSON response" })).toContainText(
    '"/orders/7"',
  );

  // Clean up through the UI.
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: `Actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page.getByText(name)).toHaveCount(0);
});
