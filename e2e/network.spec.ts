import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Request URL")).toBeVisible();
});

// Settings are shared by every test, so this only touches a made-up host.
test("saves a client certificate on the server and uses it", async ({
  page,
}) => {
  const open = async () => {
    await page.getByRole("button", { name: "Network settings" }).click();
    return page.getByRole("dialog", { name: "Network settings" });
  };
  let dialog = await open();
  await dialog.getByRole("button", { name: "Add client certificate" }).click();
  await dialog.getByLabel("Certificate 1 host").fill("mtls.invalid");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toContainText("and the key file");

  await dialog
    .getByLabel("Certificate 1 certificate file")
    .fill("/no/such.crt");
  await dialog.getByLabel("Certificate 1 key file").fill("/no/such.key");
  await dialog.getByLabel("Certificate 1 passphrase").fill("open-sesame");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();

  // The passphrase stays on the server.
  const reply = page.waitForResponse("**/api/settings");
  dialog = await open();
  expect(await (await reply).text()).not.toContain("open-sesame");
  await expect(dialog.getByLabel("Certificate 1 passphrase")).toHaveAttribute(
    "placeholder",
    /saved/,
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await page.getByLabel("Request URL").fill("https://mtls.invalid/");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(
    page.getByText(/Couldn't read the client certificate file/).first(),
  ).toBeVisible();

  dialog = await open();
  await dialog.getByRole("button", { name: "Remove certificate 1" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
});
