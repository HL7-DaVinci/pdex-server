import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { JobList } from "@/components/async-job/job-list";
import { JobStatus } from "@/components/async-job/job-status";
import type { AsyncJobResult } from "@/hooks/use-async-job";
import type { StoredJob } from "@/lib/async-job";

/**
 * The job list and the detail of the selected job. The selected job is the `job` of the URL,
 * else the first of `jobs`.
 */
export function JobResults({
  jobs,
  jobId,
  onRemoved,
  children,
}: {
  jobs: StoredJob[];
  jobId?: string;
  /** Called after a job left the store, so the page reads the jobs again. */
  onRemoved: () => void;
  children?: (result: AsyncJobResult, job: StoredJob) => ReactNode;
}) {
  const navigate = useNavigate();
  const selectedJob = jobs.find((job) => job.id === jobId) ?? jobs[0];
  if (!selectedJob) {
    return (
      <p className="text-sm text-muted-foreground">
        No jobs of this requester in this tab
      </p>
    );
  }
  return (
    <div className="grid gap-8 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <JobList
        jobs={jobs}
        selectedId={selectedJob.id}
        onSelect={(id) =>
          void navigate({
            to: ".",
            replace: true,
            search: (previous) => ({ ...previous, job: id }),
          })
        }
      />
      <JobStatus
        key={selectedJob.id}
        job={selectedJob}
        onRemoved={() => {
          onRemoved();
          // The tester can select another job while a cancel runs, so the URL of this moment decides
          void navigate({
            to: ".",
            replace: true,
            search: (previous: { job?: string }) => {
              if (previous.job !== selectedJob.id) return previous;
              const { job: _gone, ...rest } = previous;
              return rest;
            },
          });
        }}
      >
        {children && ((result) => children(result, selectedJob))}
      </JobStatus>
    </div>
  );
}
