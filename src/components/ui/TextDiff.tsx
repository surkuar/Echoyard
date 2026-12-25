"use client";

import { useEffect, useRef } from "react";
import { MergeView } from "@codemirror/merge";
import { json } from "@codemirror/lang-json";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { codeHighlight } from "@/components/ui/CodeEditor";

interface Props {
  left: string;
  right: string;
  leftLabel: string;
  rightLabel: string;
  isJson?: boolean;
}

/** Two read-only texts side by side with their differences marked. */
export default function TextDiff({
  left,
  right,
  leftLabel,
  rightLabel,
  isJson = false,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const extensions = [
      lineNumbers(),
      codeHighlight,
      EditorView.lineWrapping,
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      ...(isJson ? [json()] : []),
    ];
    const side = (doc: string, label: string) => ({
      doc,
      extensions: [
        ...extensions,
        EditorView.contentAttributes.of({ "aria-label": label }),
      ],
    });
    const view = new MergeView({
      a: side(left, leftLabel),
      b: side(right, rightLabel),
      parent: ref.current!,
      collapseUnchanged: { margin: 3, minSize: 6 },
      // Gives up on exactness for huge, very different texts.
      diffConfig: { scanLimit: 500 },
    });
    return () => view.destroy();
  }, [left, right, leftLabel, rightLabel, isJson]);
  return <div ref={ref} className="ey-code ey-merge text-xs" />;
}
