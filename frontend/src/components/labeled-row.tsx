import { useId } from "react";
import { Label } from "@/components/ui/label";

export function Row({
  label,
  htmlFor,
  compact,
  children,
}: {
  label: string;
  /** The first control is a line of text height (radio, check box), not an input. */
  compact?: boolean;
  /** The control of the label. A row with no single control is a group with this name. */
  htmlFor?: string;
  children: React.ReactNode;
}) {
  const labelId = useId();
  const height = compact ? "h-4" : "h-9";
  if (htmlFor) {
    return (
      <>
        <Label htmlFor={htmlFor} className={`${height} font-mono text-xs`}>
          {label}
        </Label>
        <div className="min-w-0 space-y-1">{children}</div>
      </>
    );
  }
  return (
    <>
      <span
        id={labelId}
        className={`flex ${height} items-center font-mono text-xs leading-none font-medium`}
      >
        {label}
      </span>
      <fieldset aria-labelledby={labelId} className="min-w-0 space-y-1">
        {children}
      </fieldset>
    </>
  );
}

export function Rule({
  children,
  spaced,
}: {
  children: React.ReactNode;
  spaced?: boolean;
}) {
  return (
    <p className={`${spaced ? "pt-2 " : ""}text-xs text-muted-foreground`}>
      {children}
    </p>
  );
}
