import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type RequestLogEntry, requestLog } from "@/lib/request-log";
import { RequestLogDrawer } from "./request-log-drawer";

vi.mock("@/components/json-viewer-dialog", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  JsonViewerDialog: ({ title }: { title: string }) => (
    <p>{`viewer ${title}`}</p>
  ),
}));

const server = "http://localhost:8080/fhir";

function logEntry(overrides: Partial<RequestLogEntry>): RequestLogEntry {
  return {
    id: crypto.randomUUID(),
    timestamp: 0,
    method: "GET",
    url: `${server}/Patient`,
    viaProxy: false,
    status: 200,
    duration: 142,
    requestHeaders: [["accept", "application/fhir+json"]],
    requestBody: null,
    responseHeaders: [["content-type", "application/fhir+json"]],
    responseBody: null,
    error: false,
    ...overrides,
  };
}

function renderDrawer() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RequestLogDrawer open onClose={vi.fn()} onPinnedChange={vi.fn()} />
    </QueryClientProvider>,
  );
}

function rows() {
  return screen.queryAllByRole("button", { expanded: false });
}

describe("RequestLogDrawer", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("fhir-server-url", server);
    requestLog.clear();
    requestLog.add(
      logEntry({
        url: `${server}/Patient?name=x%20y`,
        responseBody: {
          resourceType: "Bundle",
          type: "searchset",
          total: 1,
          entry: [{}],
        },
      }),
    );
    requestLog.add(
      logEntry({
        method: "PUT",
        url: `${server}/Consent/c1`,
        status: 403,
        error: true,
        responseBody: {
          resourceType: "OperationOutcome",
          issue: [{ severity: "error", code: "forbidden" }],
        },
      }),
    );
    requestLog.add(logEntry({ url: `${server}/metadata`, status: null }));
  });

  it("shows the status, the method, the URL and the summary of each row", () => {
    renderDrawer();

    const [metadata, consent, patient] = rows();
    expect(within(metadata).getByText("ERR")).toBeInTheDocument();
    expect(within(metadata).getByText("metadata")).toBeInTheDocument();
    expect(within(consent).getByText("403")).toBeInTheDocument();
    expect(within(consent).getByText("PUT")).toBeInTheDocument();
    expect(within(consent).getByText("Consent/c1")).toBeInTheDocument();
    expect(within(consent).getByText("error forbidden")).toBeInTheDocument();
    expect(within(patient).getByText("200")).toBeInTheDocument();
    expect(within(patient).getByText("Patient?name=x y")).toBeInTheDocument();
    expect(
      within(patient).getByText("searchset · total 1 · 1 entry"),
    ).toBeInTheDocument();
    expect(within(patient).getByText("142 ms")).toBeInTheDocument();
  });

  it("narrows the rows by the decoded URL", () => {
    renderDrawer();

    fireEvent.change(screen.getByRole("textbox", { name: "Filter by URL" }), {
      target: { value: "NAME=X Y" },
    });

    expect(rows()).toHaveLength(1);
    expect(screen.getByText("Patient?name=x y")).toBeInTheDocument();
    expect(screen.getByText("1 / 3")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Filter by URL" }), {
      target: { value: "Observation" },
    });
    expect(
      screen.getByText("No requests match the filter"),
    ).toBeInTheDocument();
  });

  it("shows the headers and opens the body of an expanded row", () => {
    renderDrawer();
    const [, consent] = rows();

    fireEvent.click(consent);

    expect(consent).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByText("accept: application/fhir+json"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("content-type: application/fhir+json"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request body" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Response body" }));
    expect(
      screen.getByText("viewer Response: PUT Consent/c1"),
    ).toBeInTheDocument();
  });

  it("empties the list with Clear", () => {
    renderDrawer();

    fireEvent.click(screen.getByRole("button", { name: "Clear log" }));

    expect(rows()).toHaveLength(0);
    expect(screen.getByText("No requests logged")).toBeInTheDocument();
  });
});
