/**
 * Markdown for docs (#93). Docs often come from imported files, so raw HTML is
 * escaped, script links are refused, and images become links rather than
 * being fetched as soon as someone opens the docs.
 */
import MarkdownIt from "markdown-it";

const markdown = new MarkdownIt({ html: false, linkify: true });

markdown.renderer.rules.link_open = (tokens, i, options, _env, self) => {
  tokens[i].attrSet("target", "_blank");
  tokens[i].attrSet("rel", "noopener noreferrer");
  return self.renderToken(tokens, i, options);
};

markdown.core.ruler.push("images_as_links", (state) => {
  for (const block of state.tokens) {
    const children = block.children;
    if (!children) continue;
    // A link can't hold another link, so inside one only the text is kept.
    let inLink = 0;
    block.children = children.flatMap((token) => {
      if (token.type === "link_open") inLink++;
      if (token.type === "link_close") inLink--;
      if (token.type !== "image") return [token];
      const text = new state.Token("text", "", 0);
      text.content = token.content || "image";
      if (inLink) return [text];
      const open = new state.Token("link_open", "a", 1);
      open.attrSet("href", String(token.attrGet("src") ?? ""));
      return [open, text, new state.Token("link_close", "a", -1)];
    });
  }
});

/** Safe HTML for `text`. */
export const renderMarkdown = (text: string): string => markdown.render(text);
