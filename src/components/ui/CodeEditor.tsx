"use client";

import { useMemo } from "react";
import CodeMirror, { EditorView } from "@uiw/react-codemirror";
import { json } from "@codemirror/lang-json";
import { xml } from "@codemirror/lang-xml";
import { useAppStore } from "@/store/useAppStore";

export type CodeLanguage = "json" | "xml" | "text";

interface Props {
  value: string;
  onChange?: (value: string) => void;
  language: CodeLanguage;
  readOnly?: boolean;
  placeholder?: string;
  "aria-label": string;
}

/** CodeMirror 6 editor with JSON/XML highlighting, folding and Ctrl/Cmd+F search. */
export default function CodeEditor({
  value,
  onChange,
  language,
  readOnly,
  placeholder,
  ...rest
}: Props) {
  const theme = useAppStore((s) => s.resolvedTheme);
  const label = rest["aria-label"];

  const extensions = useMemo(() => {
    const ext = [
      EditorView.lineWrapping,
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
      theme={theme}
      readOnly={readOnly}
      editable={!readOnly}
      placeholder={placeholder}
      height="100%"
      className="h-full text-xs [&_.cm-editor]:h-full [&_.cm-editor]:bg-transparent! [&_.cm-gutters]:bg-transparent!"
      basicSetup={{
        foldGutter: true,
        highlightActiveLine: !readOnly,
        highlightActiveLineGutter: !readOnly,
        searchKeymap: true,
      }}
    />
  );
}
