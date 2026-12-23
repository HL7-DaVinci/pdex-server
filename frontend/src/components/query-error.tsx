import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The one error text of a failed query or mutation. */
export function QueryError({
  error,
  fallback,
  className,
}: {
  error: Error | null | undefined;
  fallback?: string;
  className?: string;
}): ReactNode {
  if (!error) return null;
  return (
    <p role="alert" className={cn("text-sm text-destructive-text", className)}>
      {error.message || fallback || "Request failed"}
    </p>
  );
}
