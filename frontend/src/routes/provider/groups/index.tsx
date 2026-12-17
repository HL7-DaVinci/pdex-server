import { createFileRoute, Link } from "@tanstack/react-router";
import type { Group } from "fhir/r4";
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { ClinicalTable } from "@/components/clinical-table";
import { QueryError } from "@/components/query-error";
import { TablePagination } from "@/components/table-pagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ValueLines } from "@/components/value-lines";
import { usePagedSearch } from "@/hooks/use-paged-search";
import { codesText, lastPathPart, tokenText } from "@/lib/group-format";

export const Route = createFileRoute("/provider/groups/")({
  component: GroupSearch,
});

const FILTERS = ["identifier", "code"] as const;
type Filters = Record<(typeof FILTERS)[number], string>;
const NO_FILTERS: Filters = { identifier: "", code: "" };

function GroupSearch() {
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const params = useMemo(
    () => ({ _sort: "-_lastUpdated", ...filters }),
    [filters],
  );
  const { records, total, isLoading, isError, error, pagination } =
    usePagedSearch<Group>("Group", params);

  return (
    <div className="p-6 space-y-6">
      <section>
        <h2 className="text-base font-semibold">Group Search</h2>
        <p className="text-sm text-muted-foreground mt-0.5 mb-3">
          Filters go to the server as typed: system|value or a bare value.
        </p>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            setFilters(draft);
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {FILTERS.map((name) => (
              <div key={name} className="space-y-1.5">
                <Label
                  htmlFor={`group-${name}`}
                  className="font-mono text-xs font-medium text-muted-foreground"
                >
                  {name}
                </Label>
                <Input
                  id={`group-${name}`}
                  value={draft[name]}
                  onChange={(event) =>
                    setDraft({ ...draft, [name]: event.target.value })
                  }
                  className="h-9 font-mono text-xs"
                />
              </div>
            ))}
          </div>
          <Button type="submit" size="sm" className="gap-2">
            <Search className="h-4 w-4" />
            Search
          </Button>
        </form>
      </section>

      {isError && (
        <QueryError error={error} fallback="Failed to search Groups" />
      )}

      {!isError && (
        <section className="border-t pt-4">
          <h2 className="text-base font-semibold mb-3">
            Results
            {!isLoading && total !== undefined && (
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                (<span className="tabular">{total}</span> found)
              </span>
            )}
          </h2>
          <ClinicalTable
            loading={isLoading}
            data={records}
            keyExtractor={(group, index) => group.id ?? index}
            emptyMessage="No Groups found."
            columns={[
              {
                header: "ID",
                accessor: (group) => (
                  <Link
                    to="/provider/groups/$groupId"
                    params={{ groupId: group.id ?? "" }}
                    className="font-mono text-xs text-primary hover:underline"
                  >
                    {group.id}
                  </Link>
                ),
              },
              {
                header: "Profile",
                accessor: (group) => (
                  <ValueLines
                    values={(group.meta?.profile ?? []).map(lastPathPart)}
                  />
                ),
              },
              {
                header: "Code",
                accessor: (group) => (
                  <ValueLines values={codesText(group.code)} />
                ),
              },
              {
                header: "Identifier",
                accessor: (group) => (
                  <ValueLines
                    values={(group.identifier ?? []).map(tokenText)}
                  />
                ),
              },
              {
                header: "Members",
                accessor: (group) => (
                  <span className="tabular">{group.member?.length ?? 0}</span>
                ),
              },
              {
                header: "Last updated",
                accessor: (group) => group.meta?.lastUpdated,
                className: "font-mono text-xs",
              },
            ]}
          />
          <TablePagination {...pagination} />
        </section>
      )}
    </div>
  );
}
