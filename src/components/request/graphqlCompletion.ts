import type { CompletionContext } from "@codemirror/autocomplete";
import { EditorState, type Extension } from "@codemirror/state";
import type { SchemaHandle } from "@/lib/graphqlSchema";

/** Offer the schema's fields, arguments and types in the query editor. */
export function schemaCompletion(schema: SchemaHandle): Extension {
  const complete = (ctx: CompletionContext) => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const column = ctx.pos - line.from;
    // Inside {{ }} the variable names are offered instead.
    if (/\{\{[^}]*$/.test(line.text.slice(0, column))) return null;
    const word = ctx.matchBefore(/[$@]?\w*/);
    if (!word || (word.from === word.to && !ctx.explicit)) return null;
    const options = schema.suggest(
      ctx.state.doc.toString(),
      line.number - 1,
      column,
    );
    if (!options.length) return null;
    return {
      from: word.from,
      options: options.map((o) => ({ ...o, type: "property" })),
    };
  };
  return EditorState.languageData.of(() => [{ autocomplete: complete }]);
}
