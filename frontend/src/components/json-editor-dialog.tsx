import { AlertCircle, Code, Save } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CopyButton } from "@/components/copy-button";
import { MonacoPane } from "@/components/monaco-pane";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface JsonEditorDialogProps {
  /** The data to edit */
  data: unknown;
  /** Dialog title */
  title: string;
  /** Optional description */
  description?: string;
  /** Called when dialog is closed without saving */
  onClose: () => void;
  /** Called when user saves changes. `false` means that the data is refused. */
  onSave: (data: unknown) => false | undefined;
  /** False for a caller that sends the data, because it is not saved yet */
  successToast?: boolean;
  /** Locks the text and Save while the caller sends the data */
  saving?: boolean;
}

export const JsonEditorDialog = memo(function JsonEditorDialog({
  data,
  title,
  description,
  onClose,
  onSave,
  successToast = true,
  saving = false,
}: JsonEditorDialogProps) {
  const [editedJson, setEditedJson] = useState("");
  const [parseError, setParseError] = useState<string | null>(null);
  const [hasChanges, setHasChanges] = useState(false);
  const [askDiscard, setAskDiscard] = useState(false);
  const focusBeforeAskRef = useRef<HTMLElement | null>(null);

  const initialJson = useMemo(
    () => (data ? JSON.stringify(data, null, 2) : ""),
    [data],
  );

  // Initialize edited JSON when data changes
  useEffect(() => {
    setEditedJson(initialJson);
    setParseError(null);
    setHasChanges(false);
    setAskDiscard(false);
  }, [initialJson]);

  const handleEditorChange = useCallback(
    (value: string | undefined) => {
      const newValue = value ?? "";
      setEditedJson(newValue);
      setHasChanges(newValue !== initialJson);

      // Validate JSON
      try {
        JSON.parse(newValue);
        setParseError(null);
      } catch (e) {
        setParseError(e instanceof Error ? e.message : "Invalid JSON");
      }
    },
    [initialJson],
  );

  const handleSave = useCallback(() => {
    if (parseError) {
      toast.error("Cannot save: Invalid JSON");
      return;
    }

    try {
      const parsed = JSON.parse(editedJson);
      const taken = onSave(parsed) !== false;
      if (taken && successToast) toast.success("Changes saved");
    } catch {
      toast.error("Failed to parse JSON");
    }
  }, [editedJson, parseError, onSave, successToast]);

  const handleClose = useCallback(() => {
    if (hasChanges && !saving) {
      focusBeforeAskRef.current = document.activeElement as HTMLElement | null;
      setAskDiscard(true);
    } else onClose();
  }, [hasChanges, saving, onClose]);

  if (!data) return null;

  return (
    <Dialog open={!!data} onOpenChange={(open) => !open && handleClose()}>
      <DialogContent className="max-w-full w-[90vw] h-[90vh] flex flex-col">
        <DialogHeader className="shrink-0">
          <div className="flex items-center justify-between">
            <div className="min-w-0 wrap-anywhere">
              <DialogTitle className="flex items-center gap-2">
                <Code className="h-4 w-4" />
                {title}
              </DialogTitle>
              <DialogDescription>{description}</DialogDescription>
            </div>
            <div className="flex items-center gap-2 mr-8">
              <CopyButton text={editedJson} size="sm" />
              <Button
                size="sm"
                onClick={handleSave}
                disabled={saving || !hasChanges || !!parseError}
              >
                <Save className="h-4 w-4 mr-1" />
                Save
              </Button>
            </div>
          </div>
        </DialogHeader>

        {/* Error banner */}
        {parseError && (
          <div className="flex items-center gap-2 px-3 py-2 bg-destructive/10 border border-destructive/30 rounded-md text-destructive-text text-sm">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span className="truncate">{parseError}</span>
          </div>
        )}

        <div className="flex-1 min-h-0 border rounded-md overflow-hidden">
          <MonacoPane
            label={title}
            fallback={
              <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
                <p className="text-sm">Failed to load JSON editor</p>
                <textarea
                  aria-label={title}
                  className="mt-2 p-4 bg-muted rounded text-xs w-full h-64 font-mono"
                  value={editedJson}
                  readOnly={saving}
                  onChange={(e) => handleEditorChange(e.target.value)}
                />
              </div>
            }
            language="json"
            value={editedJson}
            onChange={handleEditorChange}
            options={{
              readOnly: saving,
              formatOnPaste: true,
              formatOnType: true,
            }}
          />
        </div>

        {/* Footer with status */}
        <div className="flex items-center justify-between text-xs text-muted-foreground pt-2">
          <span>
            {hasChanges ? (
              <span className="text-warning-text">Unsaved changes</span>
            ) : (
              "No changes"
            )}
          </span>
        </div>
      </DialogContent>

      <Dialog open={askDiscard} onOpenChange={setAskDiscard}>
        <DialogContent
          // Radix gives the focus back to a trigger, and this dialog has none
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusBeforeAskRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Discard the changes?</DialogTitle>
            <DialogDescription>
              The edited text is lost when the editor closes.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Keep editing</Button>
            </DialogClose>
            <Button
              onClick={() => {
                setAskDiscard(false);
                onClose();
              }}
            >
              Discard changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
});
