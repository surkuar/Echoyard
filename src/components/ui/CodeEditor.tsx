"use client";

import { useMemo } from "react";
import CodeMirror, { EditorView } from "@uiw/react-codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { xml } from "@codemirror/lang-xml";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { tags as t } from "@lezer/highlight";
import type { VariableMap } from "@/lib/variables";
import { graphqlLanguage } from "./graphqlLanguage";
import { variableExtensions } from "./variableHighlight";

export type CodeLanguage =
  "json" | "xml" | "graphql" | "javascript" | "markdown" | "text";

interface Props {
  value: string;
  onChange?: (value: string) => void;
  language: CodeLanguage;
  readOnly?: boolean;
  placeholder?: string;
  "aria-label": string;
  /** When given, {{variables}} are highlighted and autocompleted. */
  variables?: VariableMap;
  /** More CodeMirror extensions; keep the value stable between renders. */
  extra?: Extension;
}

/**
 * Syntax colours come from CSS variables (see globals.css), so one style
 * serves both Light and Dark without re-creating the editor on theme change.
 */
export const codeHighlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: t.propertyName, color: "var(--ey-syn-key)" },
    { tag: t.keyword, color: "var(--ey-syn-bool)" },
    { tag: t.typeName, color: "var(--ey-syn-tag)" },
    { tag: [t.variableName, t.meta], color: "var(--ey-syn-number)" },
    { tag: t.string, color: "var(--ey-syn-string)" },
    { tag: t.number, color: "var(--ey-syn-number)" },
    { tag: t.bool, color: "var(--ey-syn-bool)" },
    { tag: t.null, color: "var(--ey-syn-null)" },
    { tag: [t.tagName, t.angleBracket], color: "var(--ey-syn-tag)" },
    { tag: t.attributeName, color: "var(--ey-syn-key)" },
    { tag: t.attributeValue, color: "var(--ey-syn-string)" },
    { tag: [t.comment, t.processingInstruction], color: "var(--ey-subtle)" },
    {
      tag: [t.punctuation, t.separator, t.brace, t.squareBracket],
      color: "var(--ey-syn-punct)",
    },
  ]),
);

/** CodeMirror 6 editor with JSON/XML/GraphQL highlighting, folding and Ctrl/Cmd+F search. */
export default function CodeEditor({
  value,
  onChange,
  language,
  readOnly,
  placeholder,
  variables,
  extra,
  ...rest
}: Props) {
  const label = rest["aria-label"];

  const extensions = useMemo(() => {
    const ext = [
      EditorView.lineWrapping,
      codeHighlight,
      EditorView.contentAttributes.of({ "aria-label": label }),
    ];
    if (language === "json") ext.push(json());
    if (language === "javascript") ext.push(javascript());
    if (language === "markdown") ext.push(markdown());
    if (language === "xml") ext.push(xml());
    if (language === "graphql") ext.push(graphqlLanguage);
    if (variables) ext.push(variableExtensions(variables));
    if (extra) ext.push(extra);
    return ext;
  }, [language, label, variables, extra]);

  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      extensions={extensions}
      theme="none"
      readOnly={readOnly}
      editable={!readOnly}
      placeholder={placeholder}
      height="100%"
      className="ey-code h-full text-xs"
      basicSetup={{
        foldGutter: true,
        highlightActiveLine: !readOnly,
        highlightActiveLineGutter: !readOnly,
        searchKeymap: true,
      }}
    />
  );
}
