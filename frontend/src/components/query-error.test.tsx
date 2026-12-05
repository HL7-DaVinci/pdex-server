import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { QueryError } from "./query-error";

describe("QueryError", () => {
  it("shows nothing with no error", () => {
    const { container } = render(<QueryError error={null} fallback="F" />);
    expect(container).toBeEmptyDOMElement();
    render(<QueryError error={undefined} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the message in one alert paragraph with the error classes", () => {
    render(<QueryError error={new Error("It failed")} fallback="F" />);
    const alert = screen.getByRole("alert");
    expect(alert.tagName).toBe("P");
    expect(alert).toHaveTextContent("It failed");
    expect(alert).toHaveClass("text-sm", "text-destructive");
  });

  it("shows the fallback for an error with no message", () => {
    render(<QueryError error={new Error("")} fallback="Failed to load" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Failed to load");
  });

  it("shows Request failed for an error with no message and no fallback", () => {
    render(<QueryError error={new Error("")} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Request failed");
  });

  it("adds the class name", () => {
    render(<QueryError error={new Error("x")} className="p-6" />);
    expect(screen.getByRole("alert")).toHaveClass("p-6", "text-destructive");
  });
});
