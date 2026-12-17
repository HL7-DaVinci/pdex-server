import { cn } from "@/lib/utils";

export function StepBar({
  steps,
  current,
  onSelect,
}: {
  steps: { id: string; label: string }[];
  current: string;
  onSelect: (id: string) => void;
}) {
  return (
    <nav aria-label="Steps" className="flex gap-6 border-b">
      {steps.map((step, index) => {
        const isCurrent = step.id === current;
        return (
          <button
            key={step.id}
            type="button"
            aria-current={isCurrent ? "step" : undefined}
            aria-label={`${index + 1} ${step.label}`}
            onClick={() => onSelect(step.id)}
            className={cn(
              "-mb-px flex cursor-pointer items-center gap-2 border-b-2 px-1 pb-2.5 text-sm",
              isCurrent
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <span
              className={cn(
                "inline-flex size-5 items-center justify-center rounded-full text-xs tabular-nums",
                isCurrent
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {index + 1}
            </span>
            {step.label}
          </button>
        );
      })}
    </nav>
  );
}
