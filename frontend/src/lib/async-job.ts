import type { Parameters } from "fhir/r4";
import { type FhirError, fhirRequest } from "@/hooks/use-fhir-api";

/**
 * A FHIR async job (Bulk Data pattern), kept in sessionStorage. It is listed only
 * for the server and the requester that started it, as its summary can name
 * members of one organization.
 */
export interface StoredJob {
  id: string;
  kind: "provider-member-match" | "davinci-data-export";
  statusUrl: string;
  requestUrl: string;
  startedAt?: string;
  /** A short text of the request, for the job list. */
  summary?: string;
  /** `MatchRequester.key` of the session. A job with none belongs to the empty requester. */
  requester?: string;
}

export interface ManifestFile {
  type: string;
  url: string;
  count?: number;
}

export interface Manifest {
  transactionTime: string;
  request: string;
  requiresAccessToken: boolean;
  output: ManifestFile[];
  error: ManifestFile[];
  deleted?: ManifestFile[];
  extension?: Record<string, unknown>;
}

/** The kick-off answer was 2xx, but not 202 with a Content-Location. */
export interface KickOffError extends FhirError {
  body: string;
}

const JOBS_STORAGE_KEY = "fhir-async-jobs";
const MAX_BACKOFF_MS = 30_000;
// TanStack Query stops the interval at 0, and setTimeout runs at once for a delay above 2^31 - 1 milliseconds
const MIN_DELAY_MS = 1000;
const MAX_DELAY_MS = 2 ** 31 - 1;

// crypto.randomUUID needs a secure context, and the app also runs on plain http
function newJobId(): string {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36)}`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function startAsyncJob(
  url: string,
  body: Parameters,
  kind: StoredJob["kind"],
): Promise<StoredJob> {
  const method = "POST";
  const { status, headers, text } = await fhirRequest(url, {
    method,
    headers: {
      Accept: "application/fhir+json",
      "Content-Type": "application/fhir+json",
      Prefer: "respond-async",
    },
    body: JSON.stringify(body),
  });
  const location = headers.get("Content-Location");
  if (status !== 202 || !location) {
    const error: KickOffError = Object.assign(
      new Error(
        status === 202
          ? "Kick-off answer 202 has no Content-Location"
          : `Kick-off answer is ${status}, not 202`,
      ),
      { status, url, method, body: text },
    );
    throw error;
  }
  return {
    id: newJobId(),
    kind,
    statusUrl: new URL(location, new URL(url, window.location.origin)).href,
    requestUrl: url,
    startedAt: new Date().toISOString(),
  };
}

function isFileList(value: unknown): value is ManifestFile[] {
  return (
    Array.isArray(value) &&
    value.every((file) => isObject(file) && typeof file.url === "string")
  );
}

export function parseManifest(text: string): Manifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // The check below reports a body that is not JSON
  }
  const manifest = parsed as Partial<Manifest> | null | undefined;
  if (
    !isObject(manifest) ||
    !isFileList(manifest.output) ||
    (manifest.error !== undefined && !isFileList(manifest.error))
  ) {
    const error: FhirError = Object.assign(
      new Error("The status answer is not a manifest"),
      { body: text },
    );
    throw error;
  }
  return {
    ...manifest,
    output: manifest.output,
    error: manifest.error ?? [],
  } as Manifest;
}

export function parseNdjson(text: string): {
  resources: unknown[];
  badLines: number[];
} {
  const resources: unknown[] = [];
  const badLines: number[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    try {
      const value: unknown = JSON.parse(line);
      if (isObject(value)) {
        resources.push(value);
        return;
      }
    } catch {
      // A line that is not JSON is listed below
    }
    badLines.push(index + 1);
  });
  return { resources, badLines };
}

/** The wait before the next status request; `attempt` counts from 0. */
export function retryDelayMs(
  retryAfter: string | null,
  attempt: number,
): number {
  const value = retryAfter?.trim() ?? "";
  let delay = Math.min(MIN_DELAY_MS * 2 ** attempt, MAX_BACKOFF_MS);
  if (/^\d+$/.test(value)) {
    delay = Number(value) * 1000;
  } else if (value && !Number.isNaN(Date.parse(value))) {
    delay = Date.parse(value) - Date.now();
  }
  return Math.min(Math.max(delay, MIN_DELAY_MS), MAX_DELAY_MS);
}

function readJobs(): Record<string, StoredJob[]> {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(JOBS_STORAGE_KEY) ?? "{}");
    if (isObject(parsed)) {
      return parsed as Record<string, StoredJob[]>;
    }
  } catch {
    // A corrupt store reads as empty
  }
  return {};
}

function writeJobs(serverUrl: string, jobs: StoredJob[]): void {
  const record = readJobs();
  if (jobs.length > 0) {
    record[serverUrl] = jobs;
  } else {
    delete record[serverUrl];
  }
  sessionStorage.setItem(JOBS_STORAGE_KEY, JSON.stringify(record));
}

// Holds the jobs of each requester, so that a write does not delete those of another
function storedJobs(serverUrl: string): StoredJob[] {
  const jobs: unknown = readJobs()[serverUrl];
  return Array.isArray(jobs)
    ? jobs.filter(
        (job): job is StoredJob =>
          isObject(job) &&
          typeof job.id === "string" &&
          typeof job.statusUrl === "string",
      )
    : [];
}

export function listJobs(serverUrl: string, requester: string): StoredJob[] {
  return storedJobs(serverUrl).filter(
    (job) => (job.requester ?? "") === requester,
  );
}

export function saveJob(
  serverUrl: string,
  requester: string,
  job: StoredJob,
): void {
  writeJobs(serverUrl, [
    ...storedJobs(serverUrl).filter((stored) => stored.id !== job.id),
    { ...job, requester },
  ]);
}

export function removeJob(serverUrl: string, id: string): void {
  writeJobs(
    serverUrl,
    storedJobs(serverUrl).filter((stored) => stored.id !== id),
  );
}

export function newestFirst(jobs: StoredJob[]): StoredJob[] {
  return [...jobs].sort((a, b) =>
    (b.startedAt ?? "").localeCompare(a.startedAt ?? ""),
  );
}

/** Local date and time to the second, like `2026-12-15 14:37:22`. */
export function formatStartedAt(startedAt: string | undefined): string {
  if (!startedAt) return "-";
  const date = new Date(startedAt);
  if (Number.isNaN(date.getTime())) return startedAt;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
