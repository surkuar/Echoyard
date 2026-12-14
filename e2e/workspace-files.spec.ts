import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { WORKSPACE_DIR, WORKSPACE_PORT } from "../playwright.config";

// One folder, so one test at a time.
test.describe.configure({ mode: "serial" });
test.use({ baseURL: `http://localhost:${WORKSPACE_PORT}` });

const file = (rel: string) => path.join(WORKSPACE_DIR, rel);
const read = (rel: string) => readFile(file(rel), "utf8").catch(() => "");
async function write(rel: string, content: string) {
  await mkdir(path.dirname(file(rel)), { recursive: true });
  await writeFile(file(rel), content);
}

const REQUEST = (url: string) => `info:
  name: List users
  type: http
http:
  method: GET
  url: ${url}
`;

test.beforeAll(async () => {
  await rm(WORKSPACE_DIR, { recursive: true, force: true });
  await write(
    "collections/Team API/opencollection.yml",
    "info: {name: Team API}\n",
  );
  await write(
    "collections/Team API/List users.yml",
    REQUEST("https://api.test/users"),
  );
});

test("works on the files in the workspace folder (#51)", async ({ page }) => {
  await page.goto("/");
  const tree = page.getByRole("tree", { name: "Collections" });
  await tree.getByRole("treeitem", { name: "Team API" }).click();
  await tree.getByRole("treeitem", { name: "List users" }).click();
  const url = page.getByLabel("Request URL");
  await expect(url).toHaveValue("https://api.test/users");

  // What a `git pull` brings shows up without a reload.
  await write(
    "collections/Team API/List users.yml",
    REQUEST("https://api.test/v2/users"),
  );
  await expect(url).toHaveValue("https://api.test/v2/users", {
    timeout: 10_000,
  });

  // And what is saved in the app is in the file.
  await url.fill("https://api.test/v3/users?page=2");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect
    .poll(() => read("collections/Team API/List users.yml"))
    .toContain("url: https://api.test/v3/users?page=2");

  await page.reload();
  await expect(page.getByTitle(/files in .*workspace/)).toBeVisible();
  await expect(url).toHaveValue("https://api.test/v3/users?page=2");
  // Nothing was unsaved, so nothing had to be set aside this time.
  await expect(page.getByText("The workspace folder replaced")).toBeHidden();
});
