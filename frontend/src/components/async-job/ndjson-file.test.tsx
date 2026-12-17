import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NdjsonFile } from "./ndjson-file";

const fileUrl = `${window.location.origin}/fhir/Binary/file-1`;
const fetchMock = vi.fn();

function renderFile() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <NdjsonFile url={fileUrl} />
    </QueryClientProvider>,
  );
}

describe("NdjsonFile", () => {
  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requests ndjson and shows one row for each resource and the bad lines", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        '{"resourceType":"Patient","id":"p1"}\nnot json\n{"resourceType":"Coverage","id":"c1"}\n',
      ),
    );
    renderFile();

    expect(await screen.findByText("p1")).toBeInTheDocument();
    expect(screen.getByText("Coverage")).toBeInTheDocument();
    expect(screen.getByText("c1")).toBeInTheDocument();
    expect(
      screen.getByText("Lines that are not a JSON object: 2"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "View JSON of Patient/p1" }),
    ).toBeInTheDocument();
    const headers = (fetchMock.mock.calls[0][1] as RequestInit)
      .headers as Headers;
    expect(headers.get("Accept")).toBe("application/fhir+ndjson");
  });

  it("shows a row with no resourceType", async () => {
    fetchMock.mockResolvedValue(new Response('{"id":"x1"}\n'));
    renderFile();

    expect(await screen.findByText("(no resourceType)")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: /View JSON/ });
    expect(button.getAttribute("aria-label")).not.toContain("undefined");
  });

  it("shows the error with the URL", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 403 }));
    renderFile();

    expect(await screen.findByRole("alert")).toHaveTextContent("403");
    expect(screen.getByText(`GET ${fileUrl}`)).toBeInTheDocument();
  });
});
