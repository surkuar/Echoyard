import { describe, expect, it } from "vitest";
import type { CollectionFolder, CollectionRequest } from "../types";
import { newRequest } from "../utils";
import {
  folderFromContent,
  folderToContent,
  requestFromContent,
  requestToContent,
} from "../workspace/format";
import { fromInsomnia } from "./insomnia";
import { fromOpenApi, toOpenApi } from "./openapi";
import { fromPostman, toPostman } from "./postman";

const collection: CollectionFolder = {
  id: "c",
  type: "folder",
  name: "API",
  docs: "Collection docs",
  children: [
    {
      id: "f",
      type: "folder",
      name: "Users",
      docs: "Folder docs",
      children: [
        {
          id: "r",
          type: "request",
          request: newRequest({
            name: "List users",
            url: "{{baseUrl}}/users",
            docs: "Request docs",
          }),
        },
      ],
    },
  ],
};

/** The docs of a collection, its first folder and that folder's request. */
function docsOf(c: CollectionFolder) {
  const folder = c.children[0] as CollectionFolder;
  const request = folder.children[0] as CollectionRequest;
  return [c.docs, folder.docs, request.request.docs];
}

const all = ["Collection docs", "Folder docs", "Request docs"];

describe("docs in imports and exports (#93)", () => {
  it("survives a Postman round trip", () => {
    expect(docsOf(fromPostman(toPostman(collection)).collection)).toEqual(all);
  });

  it("reads Postman descriptions given as objects", () => {
    const { collection: c } = fromPostman({
      info: { name: "x", description: { content: "Hi", type: "text/plain" } },
      item: [{ name: "r", request: { url: "http://x" }, description: "Item" }],
    });
    expect(c.docs).toBe("Hi");
    expect((c.children[0] as CollectionRequest).request.docs).toBe("Item");
  });

  it("survives an OpenAPI round trip", () => {
    const { doc } = toOpenApi(collection);
    expect(docsOf(fromOpenApi(doc).collection)).toEqual(all);
  });

  it("imports Insomnia v4 and v5 descriptions", () => {
    const v4 = fromInsomnia({
      _type: "export",
      __export_format: 4,
      resources: [
        {
          _id: "w",
          _type: "workspace",
          name: "API",
          description: "Collection docs",
        },
        {
          _id: "g",
          _type: "request_group",
          parentId: "w",
          name: "Users",
          description: "Folder docs",
        },
        {
          _id: "r",
          _type: "request",
          parentId: "g",
          url: "http://x",
          description: "Request docs",
        },
      ],
    });
    expect(docsOf(v4.collections[0])).toEqual(all);

    const v5 = fromInsomnia({
      type: "collection.insomnia.rest/5.0",
      name: "API",
      meta: { description: "Collection docs" },
      collection: [
        {
          name: "Users",
          meta: { description: "Folder docs" },
          children: [
            { url: "http://x", meta: { description: "Request docs" } },
          ],
        },
      ],
    });
    expect(docsOf(v5.collections[0])).toEqual(all);
  });
});

describe("docs in workspace files (#93)", () => {
  const request = newRequest({ name: "r", url: "http://x", docs: "Hello" });

  it("writes and reads the docs key", () => {
    const content = requestToContent("r", request, 1);
    expect(content.doc.docs).toBe("Hello");
    expect(requestFromContent("r", content, "r").docs).toBe("Hello");

    const folder = folderToContent(
      "f",
      { name: "f", docs: "Folder" },
      "folder",
      1,
    );
    expect(folderFromContent("f", folder, "f").docs).toBe("Folder");
  });

  it("keeps the object shape, and removes docs that were cleared", () => {
    const existing = { docs: { content: "Old", type: "text/markdown" } };
    expect(requestToContent("r", request, 1, existing).doc.docs).toEqual({
      content: "Hello",
      type: "text/markdown",
    });
    const cleared = { ...request, docs: undefined };
    expect(requestToContent("r", cleared, 1, existing).doc).not.toHaveProperty(
      "docs",
    );
  });

  it("leaves a shape it can't read where it is", () => {
    const existing = { docs: ["something else"] };
    const cleared = { ...request, docs: undefined };
    expect(requestToContent("r", cleared, 1, existing).doc.docs).toEqual([
      "something else",
    ]);
  });
});
