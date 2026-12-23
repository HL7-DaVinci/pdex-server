import type { EditorProps } from "@monaco-editor/react";
import { Loader2 } from "lucide-react";
import { lazy, type ReactNode, Suspense } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { useTheme } from "@/hooks/use-theme";

const MonacoEditor = lazy(() =>
  import("@monaco-editor/react").then(async (mod) => {
    await mod.loader.init();
    return { default: mod.Editor };
  }),
);

/** The one place that loads Monaco. With no `height` it fills its parent. `fallback` shows when Monaco does not load. */
export function MonacoPane({
  label,
  fallback,
  height = "100%",
  options,
  ...props
}: Omit<EditorProps, "theme"> & { label: string; fallback: ReactNode }) {
  const { effectiveTheme } = useTheme();

  return (
    <ErrorBoundary fallback={fallback}>
      <Suspense
        fallback={
          <div className="flex items-center justify-center" style={{ height }}>
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        }
      >
        <MonacoEditor
          {...props}
          height={height}
          theme={effectiveTheme === "dark" ? "vs-dark" : "light"}
          options={{
            minimap: { enabled: false },
            fontSize: 13,
            lineNumbers: "on",
            scrollBeyondLastLine: false,
            wordWrap: "on",
            folding: true,
            automaticLayout: true,
            ariaLabel: label,
            ...options,
          }}
        />
      </Suspense>
    </ErrorBoundary>
  );
}
