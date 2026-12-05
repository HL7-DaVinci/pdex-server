import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { JsonButton, ResourceRef } from "./fhir-details";

vi.mock("@/components/json-viewer-dialog", () => ({
  JsonViewerDialog: ({
    data,
    onClose,
  }: {
    data: { resourceType: string; id?: string };
    onClose: () => void;
  }) => (
    <div>
      <p>{`viewer ${data.resourceType}${data.id ? `/${data.id}` : ""}`}</p>
      <button type="button" onClick={onClose}>
        close viewer
      </button>
    </div>
  ),
}));

describe("JsonButton", () => {
  it("opens and closes the viewer with the resource", () => {
    render(<JsonButton resource={{ resourceType: "Patient", id: "p1" }} />);
    expect(screen.queryByText("viewer Patient/p1")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "View JSON of Patient/p1" }),
    );
    expect(screen.getByText("viewer Patient/p1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "close viewer" }));
    expect(screen.queryByText("viewer Patient/p1")).toBeNull();
  });

  it("names the button by the type only when there is no id", () => {
    render(<JsonButton resource={{ resourceType: "Patient" }} />);
    fireEvent.click(
      screen.getByRole("button", { name: "View JSON of Patient" }),
    );
    expect(screen.getByText("viewer Patient")).toBeInTheDocument();
  });
});

describe("ResourceRef", () => {
  it("shows Type/id in monospace, then the JSON button", () => {
    render(<ResourceRef resource={{ resourceType: "Patient", id: "e1" }} />);
    expect(screen.getByText("Patient/e1")).toHaveClass("font-mono", "text-xs");
    const button = screen.getByRole("button", {
      name: "View JSON of Patient/e1",
    });
    expect(button).toHaveTextContent("JSON");
  });

  it("shows the id only when asked, and keeps the type in the button name", () => {
    render(
      <ResourceRef resource={{ resourceType: "Patient", id: "e1" }} idOnly />,
    );
    expect(screen.getByText("e1")).toHaveClass("font-mono", "text-xs");
    expect(screen.queryByText("Patient/e1")).toBeNull();
    expect(
      screen.getByRole("button", { name: "View JSON of Patient/e1" }),
    ).toBeInTheDocument();
  });

  it("shows the type when asked for the id only and there is no id", () => {
    render(<ResourceRef resource={{ resourceType: "Patient" }} idOnly />);
    expect(screen.getByText("Patient")).toBeInTheDocument();
  });

  it("shows the type only with no id, and the button still works", () => {
    const { container } = render(
      <ResourceRef resource={{ resourceType: "Patient" }} />,
    );
    expect(screen.getByText("Patient")).toBeInTheDocument();
    expect(container).not.toHaveTextContent("undefined");
    fireEvent.click(
      screen.getByRole("button", { name: "View JSON of Patient" }),
    );
    expect(screen.getByText(/^viewer Patient/)).toBeInTheDocument();
  });
});
