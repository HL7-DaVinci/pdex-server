import type { OnMount } from "@monaco-editor/react";
import { Loader2 } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { useTheme } from "@/hooks/use-theme";

const MonacoEditor = lazy(() =>
  import("@monaco-editor/react").then((mod) => ({ default: mod.Editor })),
);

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
  const { effectiveTheme } = useTheme();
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
      <ErrorBoundary
        fallback={
          <pre className="max-h-[28rem] overflow-auto p-3 font-mono text-xs">
            {value}
          </pre>
        }
      >
        <Suspense
          fallback={
            <div
              className="flex items-center justify-center"
              style={{ height: PLACEHOLDER_HEIGHT }}
            >
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          }
        >
          <MonacoEditor
            height={height}
            onMount={handleMount}
            language={language}
            value={value}
            theme={effectiveTheme === "dark" ? "vs-dark" : "light"}
            options={{
              readOnly: true,
              ariaLabel: label,
              minimap: { enabled: false },
              fontSize: 13,
              lineNumbers: "on",
              scrollBeyondLastLine: false,
              wordWrap: "on",
              folding: true,
              automaticLayout: true,
            }}
          />
        </Suspense>
      </ErrorBoundary>
    </section>
  );
}
