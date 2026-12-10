export type BeautifyResult =
  { ok: true; text: string } | { ok: false; error: string };

/**
 * Pretty-print JSON. Bare {{variables}} (e.g. `"id": {{userId}}`) aren't valid
 * JSON, so they're swapped for unique string tokens while parsing and put back
 * afterwards.
 */
export function beautifyJson(input: string): BeautifyResult {
  if (!input.trim()) return { ok: true, text: input };
  const placeholders: string[] = [];
  const masked = input.replace(
    /("(?:\\.|[^"\\])*")|\{\{\s*[\w.$-]+\s*\}\}/g,
    (m, str) => {
      if (str) return str; // leave variables inside strings alone
      placeholders.push(m);
      return `"__VAR_${placeholders.length - 1}__"`;
    },
  );
  try {
    const pretty = JSON.stringify(JSON.parse(masked), null, 2);
    return {
      ok: true,
      text: pretty.replace(
        /"__VAR_(\d+)__"/g,
        (_, i: string) => placeholders[Number(i)],
      ),
    };
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` };
  }
}

/** Pretty-print XML with two-space indentation. Doesn't validate. */
export function beautifyXml(input: string): BeautifyResult {
  const src = input.trim();
  if (!src) return { ok: true, text: input };
  if (!src.startsWith("<"))
    return { ok: false, error: "Invalid XML: expected a tag" };

  const tokens = src
    .replace(/>\s+</g, "><")
    .split(/(<[^>]+>)/)
    .filter((t) => t !== "");

  const lines: string[] = [];
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const pad = "  ".repeat(depth);
    if (t.startsWith("</")) {
      depth = Math.max(0, depth - 1);
      lines.push("  ".repeat(depth) + t);
    } else if (t.startsWith("<?") || t.startsWith("<!") || t.endsWith("/>")) {
      lines.push(pad + t);
    } else if (t.startsWith("<")) {
      // Keep <a>text</a> on one line.
      const text = tokens[i + 1];
      const close = tokens[i + 2];
      if (
        text !== undefined &&
        !text.startsWith("<") &&
        close?.startsWith("</")
      ) {
        lines.push(pad + t + text.trim() + close);
        i += 2;
      } else {
        lines.push(pad + t);
        depth++;
      }
    } else if (t.trim()) {
      lines.push(pad + t.trim());
    }
  }
  return { ok: true, text: lines.join("\n") };
}

export function beautify(
  input: string,
  language: "json" | "xml" | "text",
): BeautifyResult {
  if (language === "json") return beautifyJson(input);
  if (language === "xml") return beautifyXml(input);
  return { ok: true, text: input };
}
