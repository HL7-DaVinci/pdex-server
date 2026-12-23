import type { FhirResource } from "fhir/r4";
import { useState } from "react";
import type { TablePaginationProps } from "@/components/table-pagination";
import {
  type FhirError,
  getPaginationLinks,
  useResourceSearchWithParams,
} from "./use-fhir-api";
import { useFhirServer } from "./use-fhir-server";

const DEFAULT_PAGE_SIZE = 50;

export const NAME_SORT = { _sort: "family,given" };

export function usePagedSearch<T extends FhirResource>(
  resourceType: T["resourceType"],
  params: Record<string, string>,
  options?: { headers?: HeadersInit },
) {
  const { serverUrl } = useFhirServer();
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [page, setPage] = useState<{ key: string; url: string }>();

  // A page link counts only for the search that gave it, so a change of a
  // param, of the page size or of the server starts at page 1
  const key = JSON.stringify([
    serverUrl,
    resourceType,
    pageSize,
    Object.entries(params).sort(),
  ]);
  if (page && page.key !== key) setPage(undefined);
  const pageUrl = page?.key === key ? page.url : undefined;

  const { data, isLoading, isError, error } = useResourceSearchWithParams(
    serverUrl,
    resourceType,
    params,
    pageUrl,
    pageSize,
    // Each caller shows the error in the page
    { handledErrors: "all" },
    options?.headers,
  );

  const resources = (data?.entry ?? []).flatMap((entry) =>
    entry.resource ? [entry.resource] : [],
  );
  const records = resources.filter(
    (resource): resource is T => resource.resourceType === resourceType,
  );
  const included = resources.filter(
    (resource) => resource.resourceType !== resourceType,
  );
  const { previous, next } = getPaginationLinks(data);

  const pagination: TablePaginationProps = {
    shown: records.length,
    total: data?.total,
    pageSize,
    onPageSizeChange: setPageSize,
    previous,
    next,
    onPageChange: (url) => setPage({ key, url }),
    disabled: isLoading,
  };

  return {
    records,
    included,
    total: data?.total,
    isLoading,
    isError,
    error: error as FhirError | null,
    pagination,
  };
}
