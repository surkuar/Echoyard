import { execFileSync } from "node:child_process";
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

test("shows and commits changes with Git (#143)", async ({ page }) => {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: WORKSPACE_DIR, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.test");
  git("config", "commit.gpgsign", "false");
  await write(
    "collections/Team API/List users.yml",
    REQUEST("https://api.test/users"),
  );
  git("add", ".");
  git("commit", "-qm", "First");
  await write(
    "collections/Team API/List users.yml",
    REQUEST("https://api.test/v4/users"),
  );

  await page.goto("/");
  await page.getByRole("tab", { name: "Git", exact: true }).click();
  await expect(page.getByLabel("Current branch")).toHaveText("main");
  // No remote: nothing to pull from or push to.
  await expect(page.getByRole("button", { name: "Pull" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Push" })).toBeDisabled();

  const changes = page.getByRole("list", { name: "Changes" });
  await changes.getByRole("button", { name: /List users/ }).click();
  const dialog = page.getByRole("dialog", { name: "Changes to List users" });
  await expect(dialog.getByLabel("Last commit")).toContainText(
    "https://api.test/users",
  );
  await expect(dialog.getByLabel("Now", { exact: true })).toContainText(
    "https://api.test/v4/users",
  );
  await dialog.getByRole("button", { name: "Close" }).click();

  const include = changes.getByRole("checkbox", { name: "Include List users" });
  await page.getByLabel("Commit message").fill("Move to v4");
  await include.uncheck();
  await expect(
    page.getByRole("button", { name: "Commit 0 changes" }),
  ).toBeDisabled();
  await include.check();
  await page.getByRole("button", { name: "Commit 1 change" }).click();
  await expect(page.getByText("No changes")).toBeVisible();
  expect(git("log", "-1", "--format=%s").trim()).toBe("Move to v4");
});
