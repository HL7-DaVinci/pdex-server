import { type ReactNode, useId } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export function Field({
  label,
  mono,
  warning,
  warningId,
  children,
}: {
  label: string;
  /** For a label that is the name of an element or a parameter. */
  mono?: boolean;
  /** The sentence of a missing required element. It is a warning, not an error. */
  warning?: string;
  /** The id of a warning that another place shows, for a field that shares it. */
  warningId?: string;
  children: (control: {
    id: string;
    "aria-describedby": string | undefined;
  }) => ReactNode;
}) {
  const id = useId();
  const ownWarningId = `${id}-warning`;
  const describedBy =
    [warning && ownWarningId, warningId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="space-y-1.5">
      <Label
        htmlFor={id}
        className={cn("text-xs text-muted-foreground", mono && "font-mono")}
      >
        {label}
      </Label>
      {children({ id, "aria-describedby": describedBy })}
      {warning && (
        <p id={ownWarningId} className="text-xs text-warning-text">
          {warning}
        </p>
      )}
    </div>
  );
}
