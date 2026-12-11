import { APP_REQUEST_HEADER } from "@/lib/fhir-config";

export interface RequestLogEntry {
  id: string;
  /** `Date.now()` at the start of the request. */
  timestamp: number;
  method: string;
  /** The URL given to `fhirFetch`, not the `/proxy` form. */
  url: string;
  viaProxy: boolean;
  /** Null when there was no answer. */
  status: number | null;
  /** Milliseconds. */
  duration: number;
  requestHeaders: [string, string][];
  /** Parsed JSON, or the string, or null. */
  requestBody: unknown;
  responseHeaders: [string, string][];
  /** Parsed JSON, or the text when it is not JSON, or null when empty. */
  responseBody: unknown;
  error: boolean;
}

const MAX_ENTRIES = 500;

let entries: RequestLogEntry[] = [];
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** The FHIR requests of the app, newest first. */
export const requestLog = {
  add(entry: RequestLogEntry): void {
    entries = [entry, ...entries].slice(0, MAX_ENTRIES);
    emit();
  },

  clear(): void {
    if (entries.length === 0) {
      return;
    }
    entries = [];
    emit();
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  getSnapshot(): RequestLogEntry[] {
    return entries;
  },
};

/** One line for the row. */
export function summarizeBody(body: unknown): string {
  if (typeof body === "string") {
    return body.trim().slice(0, 120);
  }
  if (typeof body !== "object" || body === null) {
    return "";
  }
  const resource = body as {
    resourceType?: unknown;
    id?: unknown;
    type?: unknown;
    total?: unknown;
    entry?: unknown[];
    issue?: {
      severity?: string;
      code?: string;
      diagnostics?: string;
      details?: { text?: string };
    }[];
  };
  if (typeof resource.resourceType !== "string") {
    return "";
  }
  if (resource.resourceType === "Bundle") {
    const count = resource.entry?.length ?? 0;
    return [
      resource.type,
      typeof resource.total === "number" ? `total ${resource.total}` : "",
      `${count} ${count === 1 ? "entry" : "entries"}`,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const issue = resource.issue?.[0];
  if (resource.resourceType === "OperationOutcome" && issue) {
    const text = issue.diagnostics || issue.details?.text;
    const head = `${issue.severity} ${issue.code}`;
    return text ? `${head} · ${text}` : head;
  }
  return typeof resource.id === "string"
    ? `${resource.resourceType}/${resource.id}`
    : resource.resourceType;
}

/** The percent-decoded URL, or the raw text when decoding fails. */
export function decodeUrl(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

/**
 * The URL to show in a row: the part after `serverUrl` when the URL is under
 * it, else the whole URL.
 */
export function displayUrl(url: string, serverUrl: string): string {
  const { origin } = window.location;
  // A page link is absolute, also when the server URL is a path such as "/fhir"
  const target = URL.parse(url, origin)?.href;
  const base = URL.parse(serverUrl, origin)?.href.replace(/\/+$/, "");
  if (
    target &&
    base &&
    target.startsWith(base) &&
    "/?#".includes(target.charAt(base.length))
  ) {
    return decodeUrl(target.slice(base.length).replace(/^\//, "") || "/");
  }
  return decodeUrl(url);
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** A curl command for the request, without the marker header of the app. */
export function toCurl(entry: RequestLogEntry): string {
  const url = URL.parse(entry.url, window.location.origin)?.href ?? entry.url;
  const parts = ["curl", "-X", entry.method, shellQuote(url)];
  for (const [name, value] of entry.requestHeaders) {
    if (name.toLowerCase() !== APP_REQUEST_HEADER.toLowerCase()) {
      parts.push("-H", shellQuote(`${name}: ${value}`));
    }
  }
  if (entry.requestBody !== null) {
    const body =
      typeof entry.requestBody === "string"
        ? entry.requestBody
        : JSON.stringify(entry.requestBody);
    parts.push("--data", shellQuote(body));
  }
  return parts.join(" ");
}

/** Local time as HH:mm:ss.SSS. */
export function formatLogTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number, length = 2) =>
    String(value).padStart(length, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}
