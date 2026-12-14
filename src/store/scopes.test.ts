import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findNode } from "@/lib/tree";
import { useAppStore } from "./useAppStore";

const initial = useAppStore.getState();
const store = () => useAppStore.getState();
const row = (key: string, value: string) => ({
  id: key,
  key,
  value,
  enabled: true,
});

describe("variable scopes in the store (#55)", () => {
  beforeEach(() => useAppStore.setState(initial, true));
  afterEach(() => vi.unstubAllGlobals());

  it("resolves globals, collection, folder and request variables", () => {
    store().setGlobals([row("host", "https://x.test"), row("v", "global")]);
    const collection = store().addCollection("C");
    store().setFolderVariables(collection, [row("base", "shop")]);
    const folder = store().addFolder(collection, "F");
    store().setFolderVariables(folder, [row("v", "folder")]);
    const id = store().addRequest(folder);
    store().updateDraft({
      url: "{{host}}/{{base}}/{{v}}/{{own}}",
      variables: [row("own", "mine")],
    });
    expect(store().draft.savedId).toBe(id);
    expect(store().resolvedRequest().url).toBe(
      "https://x.test/shop/folder/mine",
    );

    // An emptied list is removed, not kept as [].
    store().setFolderVariables(folder, []);
    const node = findNode(store().collections, folder);
    expect(node?.type === "folder" && node.variables).toBeUndefined();
    expect(store().resolvedRequest().url).toBe(
      "https://x.test/shop/global/mine",
    );
  });

  it("opens the folder settings on the asked-for tab", () => {
    store().editFolderVariables("x");
    expect(store()).toMatchObject({
      folderAuthId: "x",
      folderSettingsTab: "variables",
    });
    store().editFolderAuth("x");
    expect(store().folderSettingsTab).toBe("auth");
  });
});
