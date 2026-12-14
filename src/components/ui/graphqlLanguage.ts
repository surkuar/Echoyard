import { StreamLanguage, type StringStream } from "@codemirror/language";

interface State {
  /** How deep in {}, () and [], for indentation. */
  depth: number;
  /** Inside a """block string""". */
  block: boolean;
}

const KEYWORDS = /^(query|mutation|subscription|fragment|on)$/;

function blockString(stream: StringStream, state: State): string {
  while (!stream.eol()) {
    if (stream.match('\\"""')) continue;
    if (stream.match('"""')) {
      state.block = false;
      break;
    }
    stream.next();
  }
  return "string";
}

/** Highlighting for GraphQL queries; no schema, so no checking. */
export const graphqlLanguage = StreamLanguage.define<State>({
  name: "graphql",
  startState: () => ({ depth: 0, block: false }),
  token(stream, state) {
    if (state.block) return blockString(stream, state);
    if (stream.eatSpace()) return null;
    if (stream.match('"""')) {
      state.block = true;
      return blockString(stream, state);
    }
    if (stream.match(/^"(?:\\.|[^"\\])*"?/)) return "string";
    if (stream.match("#")) {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match(/^\$\w+/)) return "variableName";
    if (stream.match(/^@\w+/)) return "meta";
    if (stream.match(/^-?\d+(\.\d+)?([eE][+-]?\d+)?/)) return "number";
    const word = stream.match(/^[A-Za-z_]\w*/) as RegExpMatchArray | null;
    if (word) {
      if (KEYWORDS.test(word[0])) return "keyword";
      if (word[0] === "true" || word[0] === "false") return "bool";
      if (word[0] === "null") return "null";
      return /^[A-Z]/.test(word[0]) ? "typeName" : "propertyName";
    }
    const c = stream.next()!;
    if ("{([".includes(c)) state.depth++;
    else if ("})]".includes(c)) state.depth--;
    return "punctuation";
  },
  indent(state, textAfter, context) {
    const closing = /^\s*[})\]]/.test(textAfter) ? 1 : 0;
    return Math.max(0, state.depth - closing) * context.unit;
  },
  languageData: { commentTokens: { line: "#" } },
});
