import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { QueryError } from "./query-error";

describe("QueryError", () => {
  it("shows nothing with no error", () => {
    const { container } = render(<QueryError error={null} fallback="F" />);
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ["It failed", "Failed to load", "It failed"],
    ["", "Failed to load", "Failed to load"],
    ["", undefined, "Request failed"],
  ])(
    "shows the message %j with the fallback %j as %j",
    (message, fallback, shown) => {
      render(<QueryError error={new Error(message)} fallback={fallback} />);
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(shown);
      expect(alert).toHaveClass("text-destructive-text");
    },
  );
});
