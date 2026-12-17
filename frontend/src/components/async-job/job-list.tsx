import { Badge } from "@/components/ui/badge";
import { useAsyncJob } from "@/hooks/use-async-job";
import { formatStartedAt, newestFirst, type StoredJob } from "@/lib/async-job";
import { cn } from "@/lib/utils";

// Each line calls useAsyncJob. The query key is the status URL, so the detail view shares this poll.
function JobLine({
  job,
  selected,
  showKind,
  onSelect,
}: {
  job: StoredJob;
  selected: boolean;
  showKind: boolean;
  onSelect: () => void;
}) {
  const { state } = useAsyncJob(job);
  const started = formatStartedAt(job.startedAt);
  const summary = job.summary ?? "-";
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      aria-label={`${state}, ${started}, ${showKind ? `${job.kind}, ` : ""}${summary}`}
      onClick={onSelect}
      className={cn(
        "flex w-full cursor-pointer flex-col gap-1 rounded-md px-3 py-2 text-left",
        selected ? "bg-primary/10" : "hover:bg-muted/60",
      )}
    >
      <span className="flex flex-wrap items-center gap-2">
        <Badge variant={state === "failed" ? "destructive" : "outline"}>
          {state}
        </Badge>
        <span className="font-mono text-xs">{started}</span>
        {showKind && <span className="font-mono text-xs">{job.kind}</span>}
      </span>
      <span className="text-xs text-muted-foreground">{summary}</span>
    </button>
  );
}

/** The jobs of a server, newest first, one line each. */
export function JobList({
  jobs,
  selectedId,
  onSelect,
}: {
  jobs: StoredJob[];
  selectedId?: string;
  onSelect: (id: string) => void;
}) {
  const showKind = new Set(jobs.map((job) => job.kind)).size > 1;
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">Submissions</h3>
      <div className="space-y-1">
        {newestFirst(jobs).map((job) => (
          <JobLine
            key={job.id}
            job={job}
            selected={job.id === selectedId}
            showKind={showKind}
            onSelect={() => onSelect(job.id)}
          />
        ))}
      </div>
    </div>
  );
}
