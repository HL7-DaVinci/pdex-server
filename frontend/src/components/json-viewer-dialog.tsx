import { Code } from "lucide-react";
import { memo, useCallback, useMemo, useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { MonacoPane } from "@/components/monaco-pane";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface JsonViewerData {
  data: unknown;
  title: string;
  description?: string;
}

interface JsonViewerDialogProps {
  /** The data to display. Can be a FHIR resource or any JSON-serializable data */
  data: unknown;
  /** Custom title. If not provided, derives from resourceType/id for FHIR resources */
  title?: string;
  /** Optional description shown below the title */
  description?: string;
  onClose: () => void;
}

/** Type guard to check if data looks like a FHIR resource */
function isFhirLike(
  data: unknown,
): data is { resourceType: string; id?: string } {
  return (
    typeof data === "object" &&
    data !== null &&
    "resourceType" in data &&
    typeof (data as Record<string, unknown>).resourceType === "string"
  );
}

export const JsonViewerDialog = memo(function JsonViewerDialog({
  data,
  title,
  description,
  onClose,
}: JsonViewerDialogProps) {
  const jsonString = useMemo(
    () => (data ? JSON.stringify(data, null, 2) : ""),
    [data],
  );

  // Derive title from FHIR resource if not provided
  const displayTitle = useMemo(() => {
    if (title) return title;
    if (isFhirLike(data)) {
      return data.id ? `${data.resourceType}/${data.id}` : data.resourceType;
    }
    return "JSON";
  }, [title, data]);

  // Default description for FHIR resources
  const displayDescription =
    description ??
    (isFhirLike(data) && !title ? "Raw JSON representation" : undefined);

  if (!data) return null;

  return (
    <Dialog open={!!data} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-full w-[90vw] h-[90vh] flex flex-col">
        <DialogHeader className="shrink-0">
          <div className="flex items-center justify-between">
            <div className="min-w-0 wrap-anywhere">
              <DialogTitle className="flex items-center gap-2">
                <Code className="h-4 w-4" />
                {displayTitle}
              </DialogTitle>
              <DialogDescription>{displayDescription}</DialogDescription>
            </div>
            <CopyButton text={jsonString} size="sm" className="mr-8" />
          </div>
        </DialogHeader>
        <div className="flex-1 min-h-0 border rounded-md overflow-hidden">
          <MonacoPane
            label={displayTitle}
            fallback={
              <pre className="h-full overflow-auto p-3 font-mono text-xs">
                {jsonString}
              </pre>
            }
            language="json"
            value={jsonString}
            options={{ readOnly: true }}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
});

/**
 * Hook to manage JSON viewer state
 */
export function useJsonViewer() {
  const [viewerData, setViewerData] = useState<JsonViewerData | null>(null);

  const openViewer = useCallback(
    (data: unknown, title: string, description?: string) => {
      setViewerData({ data, title, description });
    },
    [],
  );

  const closeViewer = useCallback(() => {
    setViewerData(null);
  }, []);

  return {
    viewerData,
    openViewer,
    closeViewer,
  };
}
