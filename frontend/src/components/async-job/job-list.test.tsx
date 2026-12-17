import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredJob } from "@/lib/async-job";
import { JobList } from "./job-list";

const server = `${window.location.origin}/fhir`;
const fetchMock = vi.fn();

function job(id: string, startedAt: string, summary?: string): StoredJob {
  return {
    id,
    kind: "provider-member-match",
    statusUrl: `${server}/status/${id}`,
    requestUrl: `${server}/op`,
    startedAt,
    summary,
  };
}

function renderList(
  jobs: StoredJob[],
  selectedId?: string,
  onSelect = vi.fn(),
) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <JobList jobs={jobs} selectedId={selectedId} onSelect={onSelect} />
    </QueryClientProvider>,
  );
}

describe("JobList", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("fhir-server-url", server);
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists the newest job first and shows a dash for a missing summary", async () => {
    fetchMock.mockImplementation(
      async () => new Response("{}", { status: 404 }),
    );
    renderList([
      job("old", "2026-12-15T08:00:00.000Z", "1 member: Okafor"),
      job("new", "2026-12-15T09:00:00.000Z"),
    ]);

    const lines = await screen.findAllByRole("button");
    expect(lines[0]).toHaveTextContent("-");
    expect(lines[1]).toHaveTextContent("1 member: Okafor");
    expect(screen.queryByText("provider-member-match")).toBeNull();
  });

  it("marks the selected job and reports a click", async () => {
    fetchMock.mockImplementation(
      async () => new Response("{}", { status: 404 }),
    );
    const onSelect = vi.fn();
    renderList(
      [
        job("a", "2026-12-15T08:00:00.000Z", "A"),
        job("b", "2026-12-15T09:00:00.000Z", "B"),
      ],
      "a",
      onSelect,
    );

    const [first, second] = await screen.findAllByRole("button");
    expect(second).toHaveAttribute("aria-current", "true");
    expect(first).not.toHaveAttribute("aria-current");
    fireEvent.click(first);
    expect(onSelect).toHaveBeenCalledWith("b");
  });

  it("takes the state of each job from its own status request", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/status/a")
        ? new Response("{}", { status: 404 })
        : new Response(null, {
            status: 202,
            headers: { "Retry-After": "120" },
          }),
    );
    renderList(
      [
        job("a", "2026-12-15T08:00:00.000Z", "A"),
        job("b", "2026-12-15T09:00:00.000Z", "B"),
      ],
      "b",
    );

    expect(await screen.findByText("failed")).toBeInTheDocument();
    expect(screen.getByText("running")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shows the kind when the kinds differ", async () => {
    fetchMock.mockImplementation(
      async () => new Response("{}", { status: 404 }),
    );
    renderList([
      job("a", "2026-12-15T08:00:00.000Z"),
      { ...job("b", "2026-12-15T09:00:00.000Z"), kind: "davinci-data-export" },
    ]);

    expect(await screen.findByText("davinci-data-export")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /, davinci-data-export, -$/ }),
    ).toBeInTheDocument();
  });

  it("renders a stored job that has no start time", async () => {
    fetchMock.mockImplementation(
      async () => new Response("{}", { status: 404 }),
    );
    const { startedAt: _gone, ...noStart } = job("x", "", "S");
    renderList([
      noStart as StoredJob,
      job("a", "2026-12-15T08:00:00.000Z", "A"),
    ]);

    const lines = await screen.findAllByRole("button");
    expect(lines[0]).toHaveTextContent("A");
    expect(lines[1]).toHaveTextContent("S");
  });
});
