import type { FhirResource } from "fhir/r4";
import {
  ClinicalTable,
  type ClinicalTableProps,
} from "@/components/clinical-table";
import { QueryError } from "@/components/query-error";
import {
  TablePagination,
  type TablePaginationProps,
} from "@/components/table-pagination";

export interface PagedSearchState<T> {
  records: T[];
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  pagination: TablePaginationProps;
}

// No wrapper element: the parent sets the space above the paging
export function PagedTable<T extends FhirResource>({
  search,
  errorFallback,
  keyExtractor = (row, index) => row.id ?? index,
  ...table
}: Omit<ClinicalTableProps<T>, "data" | "loading"> & {
  search: PagedSearchState<T>;
  errorFallback?: string;
}) {
  if (search.isError) {
    return <QueryError error={search.error} fallback={errorFallback} />;
  }
  return (
    <>
      <ClinicalTable
        {...table}
        keyExtractor={keyExtractor}
        loading={search.isLoading}
        data={search.records}
      />
      <TablePagination {...search.pagination} />
    </>
  );
}
