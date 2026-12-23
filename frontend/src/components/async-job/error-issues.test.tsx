import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorIssues } from "./error-issues";

const server = `${window.location.origin}/fhir`;
const fetchMock = vi.fn();
const file = (name: string) => ({
  type: "OperationOutcome",
  url: `${server}/Binary/${name}`,
});

function renderIssues(files: Parameters<typeof ErrorIssues>[0]["files"]) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ErrorIssues files={files} />
    </QueryClientProvider>,
  );
}

const lines = (...resources: object[]) =>
  resources.map((resource) => JSON.stringify(resource)).join("\n");

describe("ErrorIssues", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows every issue of every outcome in one table with headers", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        lines(
          {
            resourceType: "OperationOutcome",
            issue: [
              {
                severity: "information",
                code: "not-found",
                diagnostics:
                  "MemberBundle 2 (member id M1): birth date differs",
                expression: ["Parameters.parameter[1]"],
              },
              {
                severity: "error",
                code: "multiple-matches",
                diagnostics: "Two candidates",
              },
            ],
          },
          {
            resourceType: "OperationOutcome",
            issue: [
              {
                severity: "warning",
                code: "business-rule",
                diagnostics: "Rule",
              },
            ],
          },
        ),
      ),
    );
    renderIssues([file("errors")]);

    await screen.findByText("not-found");
    const table = screen.getByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Severity", "Code", "Expression", "Diagnostics"]);
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("information");
    expect(rows[0]).toHaveTextContent("not-found");
    expect(rows[0]).toHaveTextContent("Parameters.parameter[1]");
    expect(rows[0]).toHaveTextContent(
      "MemberBundle 2 (member id M1): birth date differs",
    );
    expect(rows[1]).toHaveTextContent("multiple-matches");
    expect(rows[2]).toHaveTextContent("business-rule");
    expect(
      screen.getByRole("heading", { name: "Issues in the error file" }),
    ).toBeInTheDocument();
  });

  it("falls back to details.text and shows a dash for a missing expression", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        lines({
          resourceType: "OperationOutcome",
          issue: [
            {
              severity: "error",
              code: "invalid",
              details: { text: "Detail text" },
            },
          ],
        }),
      ),
    );
    renderIssues([file("errors")]);

    expect(await screen.findByText("Detail text")).toBeInTheDocument();
    const row = screen.getAllByRole("row")[1];
    expect(within(row).getAllByRole("cell")[2]).toHaveTextContent("-");
  });

  it("counts a line that is not an OperationOutcome", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        lines(
          {
            resourceType: "OperationOutcome",
            issue: [{ severity: "error", code: "x" }],
          },
          { resourceType: "Patient" },
        ),
      ),
    );
    renderIssues([file("errors")]);

    expect(
      await screen.findByText(
        "1 resource in the error file is not an OperationOutcome",
      ),
    ).toBeInTheDocument();
  });

  it("reads several error files into one table", async () => {
    fetchMock.mockImplementation(
      async (url: string) =>
        new Response(
          lines({
            resourceType: "OperationOutcome",
            issue: [
              {
                severity: "error",
                code: url.endsWith("a") ? "code-a" : "code-b",
                diagnostics: "d",
              },
            ],
          }),
        ),
    );
    renderIssues([file("a"), file("b")]);

    expect(await screen.findByText("code-a")).toBeInTheDocument();
    expect(screen.getByText("code-b")).toBeInTheDocument();
    expect(screen.getAllByRole("table")).toHaveLength(1);
  });

  it("shows only the read error when every read failed", async () => {
    fetchMock.mockResolvedValue(new Response("nope", { status: 500 }));
    renderIssues([file("errors")]);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("No issues in the error file.")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("says that no issue was found after a successful read with none", async () => {
    fetchMock.mockResolvedValue(
      new Response(lines({ resourceType: "OperationOutcome", issue: [] })),
    );
    renderIssues([file("errors")]);

    expect(
      await screen.findByText("No issues in the error file."),
    ).toBeInTheDocument();
  });

  it("lists the lines that are not a JSON object", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        `${lines({ resourceType: "OperationOutcome", issue: [{ code: "x" }] })}\nnot json\n[1]`,
      ),
    );
    renderIssues([file("errors")]);

    expect(
      await screen.findByText("Lines that are not a JSON object: 2, 3"),
    ).toBeInTheDocument();
  });

  it("renders nothing with no error file or no error property", () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <ErrorIssues files={[]} />
        <ErrorIssues files={undefined} />
      </QueryClientProvider>,
    );

    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
