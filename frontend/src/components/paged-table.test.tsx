import { render, screen } from "@testing-library/react";
import type { Patient } from "fhir/r4";
import { describe, expect, it, vi } from "vitest";
import { type PagedSearchState, PagedTable } from "./paged-table";

function table(state: Partial<PagedSearchState<Patient>>) {
  const records = state.records ?? [];
  return (
    <PagedTable<Patient>
      search={{
        records,
        isLoading: false,
        isError: false,
        error: null,
        pagination: {
          shown: records.length,
          total: records.length,
          pageSize: 50,
          onPageSizeChange: vi.fn(),
          onPageChange: vi.fn(),
        },
        ...state,
      }}
      columns={[{ header: "ID", accessor: (patient) => patient.id }]}
      emptyMessage="No patients."
      errorFallback="Failed to load"
    />
  );
}

const show = (state: Partial<PagedSearchState<Patient>>) =>
  render(table(state));

describe("PagedTable", () => {
  it("shows the error in place of the table", () => {
    show({ isError: true, error: new Error("It failed") });
    expect(screen.getByRole("alert")).toHaveTextContent("It failed");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows the rows and the paging", () => {
    show({ records: [{ resourceType: "Patient", id: "p1" }] });
    expect(screen.getByRole("cell", { name: "p1" })).toBeInTheDocument();
    expect(screen.getByText("Showing 1 of 1")).toBeInTheDocument();
  });

  it("keeps the row of an id when the order changes", () => {
    const records: Patient[] = [
      { resourceType: "Patient", id: "p1" },
      { resourceType: "Patient", id: "p2" },
    ];
    const row = () => screen.getByRole("cell", { name: "p1" }).closest("tr");
    const { rerender } = show({ records });
    const before = row();
    rerender(table({ records: [...records].reverse() }));
    expect(row()).toBe(before);
  });
});
