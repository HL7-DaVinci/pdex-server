import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import {
  type Manifest,
  parseManifest,
  removeJob,
  retryDelayMs,
  type StoredJob,
} from "@/lib/async-job";
import { type FhirError, fhirRequest } from "./use-fhir-api";
import { useFhirServer } from "./use-fhir-server";

type JobState = "running" | "complete" | "failed" | "cancelled";

interface JobCheck {
  state: JobState;
  progress?: string;
  manifest?: Manifest;
  /** The exact text of the 200 status answer. */
  body?: string;
  error?: unknown;
  delayMs?: number;
  nextCheckAt?: number;
}

export interface AsyncJobResult {
  state: JobState;
  progress?: string;
  manifest?: Manifest;
  /** The exact text of the last 200 status answer. */
  body?: string;
  error?: unknown;
  /** `Date.now()` time of the next status request while the job runs. */
  nextCheckAt?: number;
  /** A DELETE of the job is on its way. */
  cancelling: boolean;
  checkNow(): void;
  cancel(): void;
}

const UNKNOWN_JOB = "The server does not know this job";
const TRANSIENT_STATUSES = [429, 503];

// A failure is data, so that the common error toast and the query retry do not apply
async function checkJob(job: StoredJob, attempt: number): Promise<JobCheck> {
  try {
    const { status, headers, text } = await fhirRequest(job.statusUrl, {
      headers: { Accept: "application/json" },
    });
    if (status === 202) {
      const delayMs = retryDelayMs(headers.get("Retry-After"), attempt);
      return {
        state: "running",
        progress: headers.get("X-Progress") ?? undefined,
        delayMs,
        nextCheckAt: Date.now() + delayMs,
      };
    }
    if (status === 200) {
      try {
        return { state: "complete", manifest: parseManifest(text), body: text };
      } catch (error) {
        return { state: "failed", error };
      }
    }
    const error: FhirError = Object.assign(
      new Error(`Status answer is ${status}, not 202 or 200`),
      { status, url: job.statusUrl, method: "GET" },
    );
    return { state: "failed", error };
  } catch (error) {
    const { status } = error as FhirError;
    if (status === undefined || TRANSIENT_STATUSES.includes(status)) {
      // A network error has no answer, so the wait is then the backoff
      const delayMs = retryDelayMs(
        (error as FhirError).retryAfter ?? null,
        attempt,
      );
      return {
        state: "running",
        error,
        delayMs,
        nextCheckAt: Date.now() + delayMs,
      };
    }
    // The usual cause is a server restart
    if (status === 404) {
      Object.assign(error as FhirError, { message: UNKNOWN_JOB });
    }
    return { state: "failed", error };
  }
}

export function useAsyncJob(
  job: StoredJob,
  onCancelled?: () => void,
): AsyncJobResult {
  const queryClient = useQueryClient();
  const { serverUrl } = useFhirServer();
  const queryKey = ["fhir", "async-job", job.statusUrl];

  const query = useQuery({
    queryKey,
    queryFn: () =>
      checkJob(job, queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0),
    refetchInterval: (current) =>
      current.state.data?.state === "running"
        ? (current.state.data.delayMs ?? false)
        : false,
    refetchIntervalInBackground: true,
    // A view that mounts again must not show a past time or wait a full delay
    refetchOnMount: (current) =>
      current.state.data?.state === "running" ? "always" : false,
    // A finished job must not be asked again, as the answer can change to 404
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  const cancelMutation = useMutation({
    mutationFn: () => fhirRequest(job.statusUrl, { method: "DELETE" }),
    meta: { handledErrors: "all" },
    onSuccess: async () => {
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<JobCheck>(queryKey, { state: "cancelled" });
      removeJob(serverUrl, job.id);
      onCancelled?.();
    },
  });

  const check = query.data;
  const state = check?.state ?? "running";
  const { reset: resetCancel } = cancelMutation;
  useEffect(() => {
    if (state !== "running") resetCancel();
  }, [state, resetCancel]);

  return {
    state,
    progress: check?.progress,
    manifest: check?.manifest,
    body: check?.body,
    error: check?.error ?? cancelMutation.error ?? undefined,
    nextCheckAt: check?.state === "running" ? check.nextCheckAt : undefined,
    checkNow: () => {
      void query.refetch();
    },
    cancelling: cancelMutation.isPending,
    cancel: () => cancelMutation.mutate(),
  };
}
