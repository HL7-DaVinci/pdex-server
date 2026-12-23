import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function DetailList({ children }: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-[minmax(8rem,max-content)_minmax(0,1fr)] items-baseline gap-x-6 gap-y-2 text-sm">
      {children}
    </dl>
  );
}

export function Detail({
  label,
  mono,
  children,
}: {
  label: string;
  /** For a label that is the name of an element or a parameter. */
  mono?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <dt className={cn("text-xs text-muted-foreground", mono && "font-mono")}>
        {label}
      </dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}
