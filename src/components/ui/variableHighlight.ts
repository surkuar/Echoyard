import type {
  CompletionContext,
  CompletionResult,
} from "@codemirror/autocomplete";
import { EditorState, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  MatchDecorator,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { DYNAMIC_VARIABLES, isDynamicVariable } from "@/lib/dynamicVariables";
import {
  completeVariable,
  describeSource,
  variableSource,
  variableNames,
  type VariableMap,
} from "@/lib/variables";

const has = (vars: VariableMap, name: string) =>
  Object.prototype.hasOwnProperty.call(vars, name);

function describe(vars: VariableMap, name: string): string {
  if (has(vars, name)) {
    const source = variableSource(vars, name);
    const from = source ? ` (from ${describeSource(source)})` : "";
    return `${name} = ${vars[name] || "(empty)"}${from}`;
  }
  if (isDynamicVariable(name))
    return `${name}: ${DYNAMIC_VARIABLES[name].description}, new each time you send`;
  return `${name} is not defined`;
}

/**
 * CodeMirror extensions that colour {{variables}} like the URL bar (green when
 * defined, red when not, with the value as a tooltip) and offer variable
 * names after `{{`.
 */
export function variableExtensions(vars: VariableMap): Extension {
  const decorator = new MatchDecorator({
    regexp: /\{\{\s*([\w.$-]+)\s*\}\}/g,
    decoration: (m) => {
      const name = m[1];
      const ok = has(vars, name) || isDynamicVariable(name);
      return Decoration.mark({
        class: ok ? "ey-var ey-var-ok" : "ey-var ey-var-missing",
        attributes: { title: describe(vars, name) },
      });
    },
  });
  const highlight = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = decorator.createDeco(view);
      }
      update(u: ViewUpdate) {
        this.decorations = decorator.updateDeco(u, this.decorations);
      }
    },
    { decorations: (v) => v.decorations },
  );

  const names = variableNames(vars);
  const complete = (ctx: CompletionContext): CompletionResult | null => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const c = completeVariable(line.text, ctx.pos - line.from, names, 50);
    if (!c) return null;
    return {
      from: line.from + c.from,
      to: line.from + c.to,
      options: c.options.map((name) => ({
        label: name,
        apply: `${name}}}`,
        detail: has(vars, name) ? vars[name] || "(empty)" : "dynamic",
        type: "variable",
      })),
      filter: false,
    };
  };

  return [
    highlight,
    EditorState.languageData.of(() => [{ autocomplete: complete }]),
  ];
}
