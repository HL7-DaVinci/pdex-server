import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  type FhirError,
  type RequestMeta,
  retryOnceUnlessClientError,
} from "@/hooks/use-fhir-api";

function shownUrl(url: string): string {
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.origin === window.location.origin
      ? `${parsed.pathname}${parsed.search}`
      : url;
  } catch {
    return url;
  }
}

/** Shows one toast for a failed request, unless the caller deals with the error. */
export function reportRequestError(error: FhirError, meta?: RequestMeta): void {
  const { status, url, method } = error;
  // The sign-in page deals with a 401
  if (status === 401) return;
  const handled = meta?.handledErrors;
  if (handled === "all") return;
  if (status !== undefined && handled?.includes(status)) return;

  const title = url
    ? `${method ?? "GET"} ${shownUrl(url)} failed${status === undefined ? "" : ` (${status})`}`
    : "Request failed";
  toast.error(title, {
    description: error.message,
    id: title,
    duration: 10000,
  });
}

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => reportRequestError(error, query.meta),
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) =>
        reportRequestError(error, mutation.meta),
    }),
    defaultOptions: {
      queries: {
        staleTime: 1000 * 60 * 5, // 5 minutes
        retry: retryOnceUnlessClientError,
      },
    },
  });
}
