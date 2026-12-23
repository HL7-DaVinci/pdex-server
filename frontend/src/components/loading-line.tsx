import { cn } from "@/lib/utils";

export function LoadingLine({ className }: { className?: string }) {
  return (
    <p role="status" className={cn("text-xs text-muted-foreground", className)}>
      Loading...
    </p>
  );
}
