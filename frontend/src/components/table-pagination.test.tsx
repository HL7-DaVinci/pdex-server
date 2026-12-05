import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TablePagination } from "./table-pagination";

describe("TablePagination", () => {
  it("shows the count, turns off Previous with no link, and sends the Next link on a click", () => {
    const next = "https://fhir.example.org/fhir?_getpages=abc&_offset=2";
    const onPageChange = vi.fn();
    render(
      <TablePagination
        shown={2}
        total={5}
        pageSize={50}
        onPageSizeChange={vi.fn()}
        next={next}
        onPageChange={onPageChange}
      />,
    );

    expect(screen.getByText("Showing 2 of 5")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onPageChange).toHaveBeenCalledWith(next);
  });

  it("turns off Next and turns on Previous on a last page", () => {
    const previous = "https://fhir.example.org/fhir?_getpages=abc&_offset=0";
    const onPageChange = vi.fn();
    render(
      <TablePagination
        shown={2}
        total={5}
        pageSize={50}
        onPageSizeChange={vi.fn()}
        previous={previous}
        onPageChange={onPageChange}
      />,
    );

    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(onPageChange).toHaveBeenCalledWith(previous);
  });

  it("shows nothing when there is nothing to page", () => {
    const { container } = render(
      <TablePagination
        shown={0}
        pageSize={50}
        onPageSizeChange={vi.fn()}
        onPageChange={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the pager while it loads", () => {
    render(
      <TablePagination
        shown={0}
        pageSize={50}
        onPageSizeChange={vi.fn()}
        onPageChange={vi.fn()}
        disabled
      />,
    );
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("gives each pager its own control id", () => {
    render(
      <>
        <TablePagination
          shown={1}
          pageSize={50}
          onPageSizeChange={vi.fn()}
          onPageChange={vi.fn()}
        />
        <TablePagination
          shown={1}
          pageSize={50}
          onPageSizeChange={vi.fn()}
          onPageChange={vi.fn()}
        />
      </>,
    );
    const [first, second] = screen.getAllByLabelText("Per page:");
    expect(first.id).not.toBe(second.id);
  });
});
