import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

test("changing a shortcut updates its command, tooltip and binding across reloads", async ({
  page,
}) => {
  const sidebar = page.getByRole("button", { name: "Toggle sidebar" });
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await page.keyboard.press("Control+/");
  const row = dialog.getByRole("row", { name: /Show or hide the sidebar/ });
  await row.getByRole("button", { name: /Change/ }).click();
  await page.keyboard.press("Alt+y");
  await expect(row).toContainText("Alt+Y");
  await page.keyboard.press("Escape");
  await expect(sidebar).toHaveAttribute("title", /Alt\+Y/);
  await page.reload();
  await expect(sidebar).toHaveAttribute("title", /Alt\+Y/);
  await page.keyboard.press("Control+b");
  await expect(sidebar).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Alt+y");
  await expect(sidebar).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Control+k");
  await expect(
    page.getByRole("option", { name: /Show or hide the sidebar/ }),
  ).toContainText("Alt+Y");
  await page.getByRole("option", { name: /Keyboard shortcuts/ }).click();
  await row.getByRole("button", { name: /Reset/ }).click();
  await expect(row).toContainText("Ctrl/⌘+B");
});

test("reports a conflicting binding and lets Escape cancel recording", async ({
  page,
}) => {
  await page.keyboard.press("Control+/");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const row = dialog.getByRole("row", { name: /Command palette/ });
  await row.getByRole("button", { name: /Change/ }).click();
  await page.keyboard.press("Alt+t");
  await expect(dialog.getByRole("status")).toContainText("New tab");
  await page.keyboard.press("Escape");
  await expect(row).toContainText("Ctrl/⌘+K");
  await expect(
    page.getByRole("tablist", { name: "Open requests" }).getByRole("tab"),
  ).toHaveCount(1);
});

test("shortcuts can still be reset when the palette and help keys are disabled", async ({
  page,
}) => {
  await page.keyboard.press("Control+/");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  for (const name of ["Command palette", "Keyboard shortcuts"]) {
    const row = dialog.getByRole("row", { name: new RegExp(name) });
    await row.getByRole("button", { name: /Disable/ }).click();
    await expect(row).toContainText("Off");
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+/");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Keyboard shortcuts", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Reset all" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await expect(
    page.getByRole("dialog", { name: "Command palette" }),
  ).toBeVisible();
});

test("warns about browser keys and leaves editor search to CodeMirror", async ({
  page,
}) => {
  await page.keyboard.press("Control+/");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await dialog.getByRole("button", { name: "Change Command palette" }).click();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(dialog.getByRole("status")).toContainText("browser");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Body" }).click();
  await page.getByRole("radio", { name: "raw" }).check();
  await page.getByRole("textbox", { name: "Raw body" }).click();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.locator(".cm-search")).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Command palette" }),
  ).toBeHidden();
});

test("the keyboard button is reachable on a narrow screen and regains focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 560 });
  const trigger = page.getByRole("button", {
    name: "Keyboard shortcuts",
    exact: true,
  });
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(
    true,
  );
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("turning off Send prevents implicit submission with Ctrl+Enter in the URL field", async ({
  page,
}) => {
  await page.keyboard.press("Control+/");
  await page.getByRole("button", { name: "Disable Send the request" }).click();
  await page.keyboard.press("Escape");
  const url = page.getByLabel("Request URL");
  await url.focus();
  // Some browsers submit the form on modified Enter as well as plain Enter.
  const cancelled = await url.evaluate((input) =>
    [true, false].map(
      (ctrlKey) =>
        !input.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            ctrlKey,
            bubbles: true,
            cancelable: true,
          }),
        ),
    ),
  );
  expect(cancelled).toEqual([true, false]);
});
