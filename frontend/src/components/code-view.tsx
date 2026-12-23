import type { OnMount } from "@monaco-editor/react";
import { useState } from "react";
import { MonacoPane } from "@/components/monaco-pane";

const PLACEHOLDER_HEIGHT = 96;

/** A read-only Monaco view of text, shown exactly as given. Its height follows the content up to `maxHeight`. */
export function CodeView({
  value,
  language,
  maxHeight = 448,
  label,
}: {
  value: string;
  language: "json" | "plaintext";
  maxHeight?: number;
  label: string;
}) {
  const [contentHeight, setContentHeight] = useState<number>();
  const height =
    contentHeight === undefined
      ? PLACEHOLDER_HEIGHT
      : Math.min(contentHeight, maxHeight);

  const handleMount: OnMount = (editor) => {
    setContentHeight(editor.getContentHeight());
    editor.onDidContentSizeChange((e) => setContentHeight(e.contentHeight));
  };

  return (
    <section aria-label={label} className="overflow-hidden rounded-md border">
      <MonacoPane
        label={label}
        fallback={
          <pre className="max-h-112 overflow-auto p-3 font-mono text-xs">
            {value}
          </pre>
        }
        height={height}
        onMount={handleMount}
        language={language}
        value={value}
        options={{ readOnly: true }}
      />
    </section>
  );
}
