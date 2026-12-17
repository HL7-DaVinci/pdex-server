import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ErrorBody } from "./error-body";

vi.mock("@/components/code-view", () => ({
  CodeView: ({
    value,
    language,
    label,
  }: {
    value: string;
    language: string;
    label: string;
  }) => (
    <section aria-label={label} data-language={language}>
      {value}
    </section>
  ),
}));

describe("ErrorBody", () => {
  it("shows a JSON body as json with the exact text", () => {
    const body = '{ "a" :1 }';
    render(<ErrorBody body={body} label="Answer body" />);

    const view = screen.getByLabelText("Answer body");
    expect(view.textContent).toBe(body);
    expect(view).toHaveAttribute("data-language", "json");
  });

  it("shows a body that is not JSON as plaintext with the exact text", () => {
    const body = "<html>502</html>";
    render(<ErrorBody body={body} label="Answer body" />);

    const view = screen.getByLabelText("Answer body");
    expect(view.textContent).toBe(body);
    expect(view).toHaveAttribute("data-language", "plaintext");
  });
});
