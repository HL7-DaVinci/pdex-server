import type { OperationOutcome } from "fhir/r4";
import type { ReactNode } from "react";
import { ErrorBody } from "@/components/error-body";
import { JsonButton } from "@/components/member/fhir-details";
import { QueryError } from "@/components/query-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { type AsyncJobResult, useAsyncJob } from "@/hooks/use-async-job";
import { useFhirServer } from "@/hooks/use-fhir-server";
import { formatStartedAt, removeJob, type StoredJob } from "@/lib/async-job";
import { formatLogTime } from "@/lib/request-log";
import { ManifestTable } from "./manifest-table";

/**
 * The detail of one async job, and its manifest when complete.
 * `children` gets the same job result, so a page needs no second poll.
 */
export function JobStatus({
  job,
  onRemoved,
  children,
}: {
  job: StoredJob;
  /** Called when the job leaves the store by Remove or by a cancel. */
  onRemoved?: () => void;
  children?: (result: AsyncJobResult) => ReactNode;
}) {
  const { serverUrl } = useFhirServer();
  const result = useAsyncJob(job, onRemoved);
  const {
    state,
    progress,
    manifest,
    body: statusBody,
    error,
    nextCheckAt,
    cancelling,
    checkNow,
    cancel,
  } = result;
  const { operationOutcome: outcome, body } = (error ?? {}) as {
    operationOutcome?: OperationOutcome;
    body?: string;
  };

  return (
    <div className="min-w-0 space-y-5 lg:border-l lg:pl-8">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Badge variant={state === "failed" ? "destructive" : "outline"}>
          {state}
        </Badge>
        <span className="font-mono text-xs">
          {formatStartedAt(job.startedAt)}
        </span>
        {job.summary && <span>{job.summary}</span>}
        {state !== "complete" && state !== "cancelled" && (
          <Button variant="outline" size="sm" onClick={checkNow}>
            Check now
          </Button>
        )}
        {state === "running" && (
          <Button
            variant="outline"
            size="sm"
            disabled={cancelling}
            onClick={cancel}
          >
            Cancel
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          title="Takes the job out of the list. Sends no request."
          onClick={() => {
            removeJob(serverUrl, job.id);
            onRemoved?.();
          }}
        >
          Remove
        </Button>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 text-sm">
        <dt className="font-mono text-xs text-muted-foreground">Status URL</dt>
        <dd className="font-mono text-xs break-all">{job.statusUrl}</dd>
      </dl>
      {(progress || nextCheckAt !== undefined) && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {progress && <span>{progress}</span>}
          {nextCheckAt !== undefined && (
            <span className="text-xs text-muted-foreground">
              {`Next request ${formatLogTime(nextCheckAt)}`}
            </span>
          )}
        </div>
      )}
      <QueryError error={error instanceof Error ? error : undefined} />
      {outcome && <JsonButton resource={outcome} />}
      {body && <ErrorBody body={body} label="Status answer body" />}
      {children?.(result)}
      {manifest && (
        <ManifestTable
          manifest={manifest}
          rawManifest={
            statusBody === undefined
              ? undefined
              : { url: job.statusUrl, text: statusBody }
          }
        />
      )}
    </div>
  );
}
