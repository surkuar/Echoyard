import { describe, expect, it } from "vitest";
import { docsToHtml } from "./docsExport";
import { renderMarkdown } from "./markdown";
import type { CollectionFolder } from "./types";
import { newRequest } from "./utils";

describe("renderMarkdown", () => {
  it("renders headings, lists and links that open elsewhere", () => {
    const html = renderMarkdown("# Title\n\n- [site](https://example.com)");
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">site</a>',
    );
  });

  it("escapes raw HTML and refuses script links", () => {
    const html = renderMarkdown(
      "<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[x](javascript:alert(1))",
    );
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain('href="javascript:');
  });

  it("shows images as links, so nothing is fetched", () => {
    const html = renderMarkdown("![diagram](https://example.com/a.png)");
    expect(html).not.toContain("<img");
    expect(html).toContain('href="https://example.com/a.png"');
    expect(html).toContain(">diagram</a>");
    expect(
      renderMarkdown("[![badge](https://x/b.png)](https://x)").match(/<a /g),
    ).toHaveLength(1);
  });
});

describe("docsToHtml", () => {
  it("lists folders and requests without any values", () => {
    const collection: CollectionFolder = {
      id: "c",
      type: "folder",
      name: "API <v1>",
      docs: "About the **API**.",
      children: [
        {
          id: "r",
          type: "request",
          request: newRequest({
            name: "Get user",
            url: "{{baseUrl}}/users",
            docs: "Returns one user.",
            headers: [
              {
                id: "h",
                key: "X-Api-Key",
                value: "s3cret",
                enabled: true,
                description: "Your key",
              },
            ],
          }),
        },
      ],
    };
    const html = docsToHtml(collection);
    expect(html).toContain("<title>API &lt;v1&gt;</title>");
    expect(html).toContain("<strong>API</strong>");
    expect(html).toContain("Returns one user.");
    expect(html).toContain("<code>X-Api-Key</code> Your key");
    expect(html).not.toContain("s3cret");
  });
});
