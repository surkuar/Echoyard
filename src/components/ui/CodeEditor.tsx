"use client";

import { useMemo } from "react";
import CodeMirror, { EditorView } from "@uiw/react-codemirror";
import { json } from "@codemirror/lang-json";
import { xml } from "@codemirror/lang-xml";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

export type CodeLanguage = "json" | "xml" | "text";

interface Props {
  value: string;
  onChange?: (value: string) => void;
  language: CodeLanguage;
  readOnly?: boolean;
  placeholder?: string;
  "aria-label": string;
}

/**
 * Syntax colours come from CSS variables (see globals.css), so one style
 * serves both Light and Dark without re-creating the editor on theme change.
 */
const highlight = syntaxHighlighting(
  HighlightStyle.define([
    { tag: t.propertyName, color: "var(--ey-syn-key)" },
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

/** CodeMirror 6 editor with JSON/XML highlighting, folding and Ctrl/Cmd+F search. */
export default function CodeEditor({
  value,
  onChange,
  language,
  readOnly,
  placeholder,
  ...rest
}: Props) {
  const label = rest["aria-label"];

  const extensions = useMemo(() => {
    const ext = [
      EditorView.lineWrapping,
      highlight,
      EditorView.contentAttributes.of({ "aria-label": label }),
    ];
    if (language === "json") ext.push(json());
    if (language === "xml") ext.push(xml());
    return ext;
  }, [language, label]);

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
